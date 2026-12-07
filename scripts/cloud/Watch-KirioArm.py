import base64
from contextlib import contextmanager
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from ipaddress import ip_address
import json
import os
import random
from pathlib import Path
import subprocess
import sys
import time
from urllib.request import urlopen
import uuid

import oci

BASE = Path(os.environ.get("KIRIO_OCI_DIR", Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "Agent Hub" / "oci-staging"))
PROFILE = "KIRIO"
STATE = BASE / "arm-retry-state.json"
VM_STATE = BASE / "kirio-instance.json"
LOG = BASE / "arm-retry.log"
NAME = "kirio-agent-hub"
SHAPE = "VM.Standard.A1.Flex"
TERMINAL = {"TERMINATING", "TERMINATED"}
RETRY = oci.retry.NoneRetryStrategy()
m = oci.core.models


def config_path():
    pointer = BASE / "arm-retry-config.json"
    if pointer.exists():
        return Path(json.loads(pointer.read_text(encoding="utf-8"))["config"])
    return BASE / "login-20a10763e17748ae8f794296cbf4f89a" / "config"


@contextmanager
def exclusive_run():
    """Protect manual and scheduled runs with the same OS-held lock."""
    BASE.mkdir(parents=True, exist_ok=True)
    stream = (BASE / "arm-retry.lock").open("a+b")
    if stream.tell() == 0:
        stream.write(b"0")
        stream.flush()
    stream.seek(0)
    acquired = False
    try:
        if os.name == "nt":
            import msvcrt
            try:
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError:
                yield False
                return
        else:
            import fcntl
            try:
                fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                yield False
                return
        acquired = True
        yield True
    finally:
        if acquired:
            stream.seek(0)
            if os.name == "nt":
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(stream.fileno(), fcntl.LOCK_UN)
        stream.close()


def rate_limit_delay(count, headers, now):
    delay = min(3600, 600 * 2 ** min(max(count - 1, 0), 3))
    retry_after = next((value for key, value in (headers or {}).items() if key.lower() == "retry-after"), None)
    if retry_after:
        try:
            delay = max(delay, float(retry_after))
        except ValueError:
            try:
                delay = max(delay, parsedate_to_datetime(retry_after).timestamp() - now)
            except (TypeError, ValueError, OverflowError):
                pass
    return delay + random.uniform(5, 30)


def status(message):
    with LOG.open("a", encoding="utf-8") as stream:
        stamp = datetime.now(timezone.utc).isoformat(timespec="seconds")
        stream.write(f"{stamp} {message}\n")


def write_json(path, value):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value), encoding="utf-8")
    temporary.replace(path)


def read_token(cfg):
    token = Path(cfg["security_token_file"]).read_text().strip()
    payload = token.split(".")[1]
    expires = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))["exp"]
    return token, expires


def signer():
    cfg = oci.config.from_file(str(config_path()), PROFILE)
    token, expires = read_token(cfg)
    if expires <= time.time():
        raise RuntimeError("OCI login expired. Browser reauthentication is required.")
    if expires < time.time() + 900:
        refreshed = subprocess.run(
            [str(Path(sys.executable).with_name("oci.exe")), "session", "refresh",
             "--config-file", str(config_path()), "--profile", PROFILE, "--auth", "security_token"],
            env=dict(os.environ, OCI_CLI_SUPPRESS_FILE_PERMISSIONS_WARNING="True"),
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=50,
        )
        if refreshed.returncode != 0:
            raise RuntimeError("OCI session refresh failed. Browser reauthentication is required.")
        token, expires = read_token(cfg)
        if expires <= time.time():
            raise RuntimeError("The refreshed OCI login is expired.")
        status("OCI session refreshed.")
    key = oci.signer.load_private_key_from_file(cfg["key_file"])
    return cfg, oci.auth.signers.SecurityTokenSigner(token, key)


def pages(method, *arguments, **options):
    return oci.pagination.list_call_get_all_results(method, *arguments, **options).data


def named(items, name):
    matches = [item for item in items if item.display_name == name and item.lifecycle_state not in TERMINAL]
    if len(matches) != 1:
        raise RuntimeError(f"Expected one existing {name} resource.")
    return matches[0]


def run(state):
    cfg, auth = signer()
    if cfg["region"] != "ap-tokyo-1":
        raise RuntimeError("Unexpected OCI region.")
    tenancy = cfg["tenancy"]
    clients = {"signer": auth, "retry_strategy": RETRY, "timeout": (5, 25)}
    identity = oci.identity.IdentityClient(cfg, **clients)
    network = oci.core.VirtualNetworkClient(cfg, **clients)
    compute = oci.core.ComputeClient(cfg, **clients)
    block = oci.core.BlockstorageClient(cfg, **clients)
    home = [item.region_name for item in identity.list_region_subscriptions(tenancy).data if item.is_home_region]
    if home != ["ap-tokyo-1"]:
        raise RuntimeError("Tokyo is not the verified home region; stopped to protect the free allowance.")
    domains = identity.list_availability_domains(tenancy).data
    if len(domains) != 1:
        raise RuntimeError("The approved Tokyo availability domain configuration changed.")
    ad = domains[0].name
    compartments = [tenancy] + [
        item.id for item in pages(identity.list_compartments, tenancy,
                                  compartment_id_in_subtree=True, access_level="ANY", lifecycle_state="ACTIVE")
    ]
    instances = [item for compartment in compartments for item in pages(compute.list_instances, compartment)
                 if item.lifecycle_state not in TERMINAL]
    matches = [item for item in instances if item.display_name == NAME]
    if len(matches) > 1:
        raise RuntimeError("More than one Kirio instance found; stopped without launching.")
    vm = next(iter(matches), None)
    marker = json.loads(VM_STATE.read_text()) if VM_STATE.exists() else {}
    if marker and (vm is None or marker.get("instance_id") != vm.id):
        raise RuntimeError("Previously accepted instance is missing or different; stopped to prevent duplicates.")

    with urlopen("https://api.ipify.org", timeout=8) as response:
        current_ip = ip_address(response.read(64).decode("ascii").strip())
    if current_ip.version != 4 or not current_ip.is_global:
        raise RuntimeError("Could not confirm the PC's current public IPv4 address.")
    source = f"{current_ip}/32"
    vcn = named(pages(network.list_vcns, tenancy), "kirio-free-vcn")
    subnet = named(pages(network.list_subnets, tenancy, vcn_id=vcn.id), "kirio-free-subnet")
    security = named(pages(network.list_security_lists, tenancy, vcn_id=vcn.id), "kirio-free-ssh")
    rules = security.ingress_security_rules
    if subnet.security_list_ids != [security.id] or subnet.ipv6_cidr_blocks or len(rules) != 1:
        raise RuntimeError("The existing subnet has unexpected ingress configuration.")
    rule = rules[0]
    if rule.protocol != "6" or not rule.tcp_options or not rule.tcp_options.destination_port_range:
        raise RuntimeError("The existing security list does not allow only SSH.")
    ports = rule.tcp_options.destination_port_range
    if rule.source != source or (ports.min, ports.max) != (22, 22):
        raise RuntimeError("The PC's current IPv4 no longer matches the SSH rule, or the port rule changed.")
    pub = (Path.home() / ".ssh" / "kirio-oci-ed25519.pub").read_text().strip()
    if not pub.startswith("ssh-ed25519 "):
        raise RuntimeError("The PC's dedicated public SSH key is unavailable.")

    if vm is None:
        # Refuse if any A1 is already active so this cannot consume another VM's free allocation.
        if any(item.shape == SHAPE for item in instances):
            raise RuntimeError("An existing Ampere instance already uses this account's free allowance.")
        sizes = []
        for compartment in compartments:
            for method, extra in ((block.list_volumes, {}), (block.list_boot_volumes, {"availability_domain": ad})):
                sizes.extend(int(item.size_in_gbs) for item in pages(method, compartment_id=compartment, **extra)
                             if item.lifecycle_state not in TERMINAL)
        if sum(sizes) + 50 > 200:
            raise RuntimeError("The new boot disk would exceed the 200 GB free storage allowance.")
        attempted = state.get("attempt", 0)
        # Recover an ambiguous network failure with the original request token and shape.
        request = state.get("request")
        if not request:
            cores, memory = ((2, 12), (1, 8))[attempted % 2]
            images = compute.list_images(tenancy, shape=SHAPE, operating_system="Canonical Ubuntu",
                                         lifecycle_state="AVAILABLE", sort_by="TIMECREATED", sort_order="DESC").data
            image = next(item for item in images if item.display_name.startswith("Canonical-Ubuntu-24.04-Minimal-aarch64-"))
            request = {"cores": cores, "memory": memory, "image": image.id, "token": str(uuid.uuid4())}
            state["request"] = request
            write_json(STATE, state)
        cores, memory = request["cores"], request["memory"]
        if (cores, memory) not in ((2, 12), (1, 8)):
            raise RuntimeError("Unexpected instance shape configuration.")
        details = m.LaunchInstanceDetails(
            availability_domain=ad, compartment_id=tenancy, display_name=NAME, shape=SHAPE,
            shape_config=m.LaunchInstanceShapeConfigDetails(ocpus=cores, memory_in_gbs=memory),
            source_details=m.InstanceSourceViaImageDetails(image_id=request["image"], boot_volume_size_in_gbs=50,
                                                            boot_volume_vpus_per_gb=10),
            create_vnic_details=m.CreateVnicDetails(subnet_id=subnet.id, assign_public_ip=True, assign_ipv6_ip=False),
            metadata={"ssh_authorized_keys": pub},
        )
        status(f"Requesting Tokyo A1 {cores} OCPU / {memory} GB with 50 GB boot disk and restricted SSH.")
        try:
            vm = compute.launch_instance(details, opc_retry_token=request["token"]).data
        except oci.exceptions.ServiceError as error:
            if error.status == 500 and "out of host capacity" in error.message.lower():
                status("Oracle rejected the launch: Out of host capacity. Next scheduled attempt in five minutes.")
                state.pop("request", None)
                state["attempt"] = attempted + 1
                state["rate_limit_count"] = 0
                state["wait_until"] = time.time() + 300
                state["phase"] = "capacity_wait"
                write_json(STATE, state)
                return
            raise
        write_json(VM_STATE, {"instance_id": vm.id, "allowed_source": source})
        state["phase"] = "provisioning"
        status("Oracle accepted the instance. Polling without new launches.")

    if vm.shape != SHAPE or (vm.shape_config.ocpus, vm.shape_config.memory_in_gbs) not in ((2, 12), (1, 8)):
        raise RuntimeError("A Kirio instance exists, but does not match the approved free shape.")
    if (vm.metadata or {}).get("ssh_authorized_keys", "").strip() != pub:
        raise RuntimeError("The instance does not have this PC's dedicated SSH key; stopped before migration.")
    if vm.lifecycle_state != "RUNNING":
        if vm.lifecycle_state not in {"PROVISIONING", "STARTING"}:
            raise RuntimeError(f"Kirio instance is {vm.lifecycle_state}; stopped for review.")
        status(f"Kirio instance is {vm.lifecycle_state}. Waiting for RUNNING.")
        return
    for attachment in pages(compute.list_vnic_attachments, tenancy, instance_id=vm.id):
        if attachment.lifecycle_state != "ATTACHED":
            continue
        nic = network.get_vnic(attachment.vnic_id).data
        if nic.subnet_id != subnet.id or nic.nsg_ids or not nic.public_ip or not nic.is_primary:
            raise RuntimeError("The new instance's primary network does not match the intended SSH restriction.")
        write_json(VM_STATE, {"instance_id": vm.id, "public_ip": nic.public_ip, "subnet_id": subnet.id,
                              "security_list_id": security.id, "allowed_source": source})
        state.pop("request", None)
        state["result"] = "running"
        state["phase"] = "running"
        write_json(STATE, state)
        status("Kirio instance RUNNING with restricted SSH. Provisioning retries stopped.")
        return
    status("Waiting for the primary network attachment.")


def check_once():
    state = json.loads(STATE.read_text()) if STATE.exists() else {}
    state["checked_at"] = datetime.now(timezone.utc).isoformat()
    write_json(STATE, state)
    if state.get("result") == "running":
        return
    if state.get("result") == "blocked":
        if state.get("block_reason") != "authentication":
            return
        try:
            signer()
        except Exception:
            return
        state.pop("result", None)
        state.pop("block_reason", None)
        state.pop("last_error", None)
        state.pop("wait_until", None)
        write_json(STATE, state)
        status("Fresh OCI authentication detected. Resuming the original provisioning request.")
    if state.get("wait_until", 0) > time.time():
        return
    try:
        run(state)
    except oci.exceptions.ServiceError as error:
        if error.status == 429:
            state["rate_limit_count"] = state.get("rate_limit_count", 0) + 1
            delay = rate_limit_delay(state["rate_limit_count"], error.headers, time.time())
            state["wait_until"] = time.time() + delay
            state["phase"] = "rate_limit_wait"
            write_json(STATE, state)
            status(f"Oracle rate limit (HTTP 429); next API attempt after {int(delay)} seconds.")
        elif error.status == 401:
            state.update(result="blocked", block_reason="authentication", phase="authentication_required",
                         last_error="OCI rejected the login. Browser reauthentication is required.")
            write_json(STATE, state)
            status(state["last_error"])
        else:
            state["result"] = "blocked"
            state["block_reason"] = "service_error"
            state["phase"] = "review_required"
            state["last_error"] = f"HTTP {error.status} ({error.code})"
            write_json(STATE, state)
            status(f"OCI returned HTTP {error.status} ({error.code}); retries stopped for review.")
    except (OSError, oci.exceptions.RequestException, subprocess.TimeoutExpired) as error:
        state["phase"] = "network_wait"
        state["wait_until"] = time.time() + 300
        write_json(STATE, state)
        status(f"Transient {type(error).__name__}; the next scheduled run will retry.")
    except Exception as error:
        state["result"] = "blocked"
        reason = str(error) if type(error) is RuntimeError else type(error).__name__
        authentication = any(text in reason for text in ("login expired", "session refresh failed", "login is expired"))
        state["block_reason"] = "authentication" if authentication else "configuration"
        state["phase"] = "authentication_required" if authentication else "review_required"
        state["last_error"] = reason
        write_json(STATE, state)
        status(f"Retries stopped: {reason}")


def main():
    with exclusive_run() as acquired:
        if acquired:
            check_once()


if __name__ == "__main__":
    main()

