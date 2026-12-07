"""Offline tests: never contact OCI or create cloud resources."""
import importlib.util
from contextlib import ExitStack
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch, MagicMock
from types import SimpleNamespace as Obj
import json

spec = importlib.util.spec_from_file_location("retry_worker", Path(__file__).with_name("Watch-KirioArm.py"))
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class RetryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.base = Path(self.temp.name)
        self.patches = [patch.object(worker, name, value) for name, value in {
            "BASE": self.base, "STATE": self.base / "state.json",
            "VM_STATE": self.base / "vm.json", "LOG": self.base / "log.txt",
        }.items()]
        for item in self.patches:
            item.start()

    def tearDown(self):
        for item in reversed(self.patches):
            item.stop()
        self.temp.cleanup()

    def save(self, state):
        worker.write_json(worker.STATE, state)

    def state(self):
        return json.loads(worker.STATE.read_text())

    def test_cooldown_survives_restart_without_any_api_call(self):
        self.save({"wait_until": 1500, "request": {"token": "original"}})
        with patch.object(worker.time, "time", return_value=1000), patch.object(worker, "run") as run:
            worker.main()
            worker.main()
        run.assert_not_called()
        self.assertEqual(self.state()["request"]["token"], "original")
        self.assertIn("checked_at", self.state())

    def test_rate_limit_keeps_retry_identity_and_increases_backoff(self):
        self.save({"request": {"token": "original"}})
        error = worker.oci.exceptions.ServiceError(429, "TooManyRequests", {}, "throttled")
        with patch.object(worker.time, "time", return_value=1000), patch.object(worker.random, "uniform", return_value=5), \
             patch.object(worker, "run", side_effect=error):
            worker.main()
        self.assertEqual(self.state()["wait_until"], 1605)
        self.assertEqual(self.state()["request"]["token"], "original")
        state = self.state()
        state["wait_until"] = 0
        self.save(state)
        with patch.object(worker.time, "time", return_value=2000), patch.object(worker.random, "uniform", return_value=5), \
             patch.object(worker, "run", side_effect=error):
            worker.main()
        self.assertEqual(self.state()["wait_until"], 3205)
        self.assertEqual(self.state()["rate_limit_count"], 2)

    def test_provider_retry_after_is_respected(self):
        with patch.object(worker.random, "uniform", return_value=5):
            self.assertEqual(worker.rate_limit_delay(1, {"Retry-After": "2400"}, 1000), 2405)
            self.assertEqual(worker.rate_limit_delay(1, {"retry-after": "Thu, 01 Jan 1970 01:00:00 GMT"}, 1000), 2605)
            self.assertEqual(worker.rate_limit_delay(50, {}, 1000), 3605)

    def test_expired_auth_stops_and_new_auth_resumes_same_request(self):
        self.save({"request": {"token": "original"}})
        with patch.object(worker, "run", side_effect=RuntimeError("OCI login expired. Browser reauthentication is required.")):
            worker.main()
        self.assertEqual(self.state()["block_reason"], "authentication")
        with patch.object(worker, "signer", side_effect=RuntimeError("expired")), patch.object(worker, "run") as run:
            worker.main()
        run.assert_not_called()
        with patch.object(worker, "signer", return_value=({}, None)), patch.object(worker, "run") as run:
            worker.main()
        run.assert_called_once()
        self.assertEqual(run.call_args.args[0]["request"]["token"], "original")
        self.assertNotIn("result", self.state())

    def test_safety_block_is_never_auto_cleared(self):
        self.save({"result": "blocked", "block_reason": "configuration"})
        with patch.object(worker, "signer") as signer, patch.object(worker, "run") as run:
            worker.main()
        signer.assert_not_called()
        run.assert_not_called()

    def test_accepted_vm_never_launches_again(self):
        self.save({"result": "running"})
        with patch.object(worker, "run") as run:
            worker.main()
        run.assert_not_called()

    def test_manual_and_scheduled_processes_share_exclusive_lock(self):
        with worker.exclusive_run() as first:
            self.assertTrue(first)
            with worker.exclusive_run() as second:
                self.assertFalse(second)
        with worker.exclusive_run() as next_run:
            self.assertTrue(next_run)

    def test_network_failure_preserves_original_launch_token(self):
        self.save({"request": {"token": "original"}})
        with patch.object(worker.time, "time", return_value=1000), patch.object(worker, "run", side_effect=OSError("offline")):
            worker.main()
        self.assertEqual(self.state()["request"]["token"], "original")
        self.assertEqual(self.state()["wait_until"], 1300)
        self.assertNotIn("result", self.state())

    def cloud(self, stack, *, home="ap-tokyo-1", instances=None, disk_gb=0):
        identity, network, compute, block = [MagicMock() for _ in range(4)]
        identity.list_region_subscriptions.return_value.data = [Obj(region_name=home, is_home_region=True)]
        identity.list_availability_domains.return_value.data = [Obj(name="AD1")]
        rule = Obj(protocol="6", source="8.8.8.8/32", tcp_options=Obj(destination_port_range=Obj(min=22, max=22)))
        def resource(name, **values):
            return Obj(display_name=name, lifecycle_state="AVAILABLE", **values)
        outputs = {
            identity.list_compartments: [], compute.list_instances: instances or [],
            network.list_vcns: [resource("kirio-free-vcn", id="vcn")],
            network.list_subnets: [resource("kirio-free-subnet", id="subnet", security_list_ids=["security"], ipv6_cidr_blocks=[])],
            network.list_security_lists: [resource("kirio-free-ssh", id="security", ingress_security_rules=[rule])],
            block.list_volumes: [Obj(size_in_gbs=disk_gb, lifecycle_state="AVAILABLE")] if disk_gb else [],
            block.list_boot_volumes: [],
        }
        stack.enter_context(patch.object(worker, "pages", side_effect=lambda method, *args, **kwargs: outputs[method]))
        stack.enter_context(patch.object(worker, "signer", return_value=({"region":"ap-tokyo-1", "tenancy":"tenancy"}, None)))
        for module, name, client in [(worker.oci.identity, "IdentityClient", identity),
                                      (worker.oci.core, "VirtualNetworkClient", network),
                                      (worker.oci.core, "ComputeClient", compute),
                                      (worker.oci.core, "BlockstorageClient", block)]:
            stack.enter_context(patch.object(module, name, return_value=client))
        response = MagicMock()
        response.__enter__.return_value.read.return_value = b"8.8.8.8"
        stack.enter_context(patch.object(worker, "urlopen", return_value=response))
        stack.enter_context(patch.object(worker.Path, "home", return_value=self.base))
        (self.base / ".ssh").mkdir()
        (self.base / ".ssh" / "kirio-oci-ed25519.pub").write_text("ssh-ed25519 test-key")
        return compute

    def test_non_home_region_never_launches(self):
        with ExitStack() as stack:
            compute = self.cloud(stack, home="ap-osaka-1")
            with self.assertRaisesRegex(RuntimeError, "home region"):
                worker.run({})
            compute.launch_instance.assert_not_called()

    def test_disk_budget_and_existing_arm_stop_creation(self):
        for existing, storage in [([], 151), ([Obj(display_name="another-vm", shape=worker.SHAPE, lifecycle_state="RUNNING")], 0)]:
            with self.subTest(storage=storage), ExitStack() as stack:
                compute = self.cloud(stack, instances=existing, disk_gb=storage)
                with self.assertRaisesRegex(RuntimeError, "free storage|free allowance"):
                    worker.run({})
                compute.launch_instance.assert_not_called()
            (self.base / ".ssh" / "kirio-oci-ed25519.pub").unlink()
            (self.base / ".ssh").rmdir()

    def test_launch_uses_approved_limits_and_keeps_receipt(self):
        with ExitStack() as stack:
            compute = self.cloud(stack)
            compute.list_images.return_value.data = [Obj(display_name="Canonical-Ubuntu-24.04-Minimal-aarch64-fixture", id="image")]
            compute.launch_instance.return_value.data = Obj(id="accepted-vm", shape=worker.SHAPE,
                shape_config=Obj(ocpus=2, memory_in_gbs=12), metadata={"ssh_authorized_keys":"ssh-ed25519 test-key"},
                lifecycle_state="PROVISIONING")
            state = {}
            worker.run(state)
            call = compute.launch_instance.call_args
            details = call.args[0]
            self.assertEqual((details.shape, details.shape_config.ocpus, details.shape_config.memory_in_gbs), (worker.SHAPE, 2, 12))
            self.assertEqual(details.source_details.boot_volume_size_in_gbs, 50)
            self.assertEqual(call.kwargs["opc_retry_token"], state["request"]["token"])
            self.assertEqual(json.loads(worker.VM_STATE.read_text())["instance_id"], "accepted-vm")
            self.assertNotIn("result", state)


if __name__ == "__main__":
    unittest.main()
