"""Create only one explicitly requested, free-tier Phoenix A1 VM.

Default invocation is read-only. --apply performs one bounded capacity pass.
Uncertain requests retain their retry token; this script never blindly launches
another VM. Existing Tokyo resources and existing VCNs are never modified.
"""
import argparse
import importlib.util
import ipaddress
import json
from pathlib import Path
from urllib.request import urlopen
import uuid
import oci

spec = importlib.util.spec_from_file_location('phoenix_inspect', Path(__file__).with_name('Inspect-Phoenix.py'))
inspect = importlib.util.module_from_spec(spec)
spec.loader.exec_module(inspect)
m = oci.core.models
BASE = inspect.BASE
STATE = BASE / 'provision-state.json'
NAME = 'autoss-phoenix'
TAG = {'autoss-deployment': 'phoenix-v1'}


def save(value):
    temporary = STATE.with_suffix('.tmp')
    temporary.write_text(json.dumps(value, indent=2), encoding='utf-8')
    temporary.replace(STATE)


def candidates(plan, domains):
    return [(ad, cpu, ram) for cpu, ram in [(2, 12), (1, 6)]
            if cpu + plan['existing_a1_ocpus'] <= 2
            and ram + plan['existing_a1_memory_gb'] <= 12
            for ad in domains]


def owned(rows, name):
    matches = [row for row in rows if row.display_name == name
               and row.lifecycle_state not in {'TERMINATED', 'DELETED'}]
    if len(matches) > 1:
        raise RuntimeError('Duplicate resource names found; no further allocation permitted.')
    if matches and any((matches[0].freeform_tags or {}).get(k) != v for k, v in TAG.items()):
        raise RuntimeError('Resource name belongs to another deployment; refusing to modify it.')
    return next(iter(matches), None)


def capacity_rejection(error):
    return (isinstance(error, oci.exceptions.ServiceError) and error.status == 500
            and 'out of host capacity' in error.message.lower())


def check_vm(vm, pub):
    if vm.shape != 'VM.Standard.A1.Flex' or (vm.shape_config.ocpus, vm.shape_config.memory_in_gbs) not in {(2, 12), (1, 6)}:
        raise RuntimeError('Existing VM does not match the approved free configuration.')
    if (vm.metadata or {}).get('ssh_authorized_keys', '').strip() != pub:
        raise RuntimeError('Existing VM has a different administrator key.')


def main(apply):
    cfg, signer = inspect.session()
    options = {'signer': signer, 'retry_strategy': oci.retry.NoneRetryStrategy(), 'timeout': (10, 40)}
    identity = oci.identity.IdentityClient(cfg, **options)
    network = oci.core.VirtualNetworkClient(cfg, **options)
    compute = oci.core.ComputeClient(cfg, **options)
    tenancy = cfg['tenancy']
    if [r.region_name for r in inspect.all_rows(identity.list_region_subscriptions, tenancy) if r.is_home_region] != [inspect.REGION]:
        raise RuntimeError('Phoenix is not this tenancy home region; stopped.')
    pub = (Path.home() / '.ssh' / 'kirio-oci-ed25519.pub').read_text().strip()
    if not pub.startswith('ssh-ed25519 '):
        raise RuntimeError('Dedicated SSH public key is missing.')
    state = json.loads(STATE.read_text()) if STATE.exists() else {'tenancy': tenancy, 'region': inspect.REGION, 'requests': {}, 'capacity_failures': []}
    if state['tenancy'] != tenancy or state['region'] != inspect.REGION:
        raise RuntimeError('Saved deployment belongs to another account; stopped.')
    vm = owned(inspect.all_rows(compute.list_instances, tenancy), NAME)
    if vm:
        check_vm(vm, pub)
        state['instance_id'] = vm.id
        save(state)
        print(json.dumps({'created_new': False, 'instance_id': vm.id, 'state': vm.lifecycle_state}))
        return
    if state.get('instance_id'):
        raise RuntimeError('Previously allocated VM is missing; do not automatically replace it.')
    if state.get('launch'):
        # A previous response was lost. Human review or a same-token recovery is
        # required, never an allocation with a fresh token after an unknown result.
        raise RuntimeError('An earlier launch has an unknown result. Inspect its saved request before retrying.')
    report = inspect.inspect_account()
    if not apply:
        print(json.dumps({'read_only': True, 'plan': report['plan'], 'image': report['image'], 'domains': report['availability_domains']}))
        return
    with urlopen('https://api.ipify.org', timeout=10) as response:
        address = ipaddress.ip_address(response.read(64).decode('ascii').strip())
    if address.version != 4 or not address.is_global:
        raise RuntimeError('Could not verify administrator public IPv4.')
    source = str(address) + '/32'
    if state.get('ssh_source') not in (None, source):
        raise RuntimeError('Administrator address changed; review the existing restricted SSH rule.')
    state['ssh_source'] = source
    save(state)

    def ensure(key, list_method, create_method, details, **list_options):
        name = NAME + '-' + key
        rows = inspect.all_rows(list_method, tenancy, **list_options)
        found = owned(rows, name)
        if found:
            if state.get(key) not in (None, found.id):
                raise RuntimeError('Saved resource identity changed.')
            state[key] = found.id
            save(state)
            return found
        if state.get(key):
            raise RuntimeError('Previously created resource is missing; stopped.')
        token = state['requests'].setdefault(key, str(uuid.uuid4()))
        save(state)
        created = create_method(details, opc_retry_token=token).data
        state[key] = created.id
        save(state)
        return created

    live_vcns = [v for compartment in report['compartments'] for v in inspect.all_rows(network.list_vcns, compartment)
                 if v.lifecycle_state not in {'TERMINATED', 'DELETED'}]
    if len(live_vcns) >= 2 and not owned(live_vcns, NAME + '-vcn'):
        raise RuntimeError('Free VCN count exhausted; existing networks will not be modified.')
    common = {'compartment_id': tenancy, 'freeform_tags': TAG}
    vcn = ensure('vcn', network.list_vcns, network.create_vcn,
        m.CreateVcnDetails(**common, display_name=NAME+'-vcn', cidr_block='10.44.0.0/16', dns_label='autossphx'))
    gateway = ensure('internet', network.list_internet_gateways, network.create_internet_gateway,
        m.CreateInternetGatewayDetails(**common, display_name=NAME+'-internet', vcn_id=vcn.id, is_enabled=True), vcn_id=vcn.id)
    security = ensure('ssh', network.list_security_lists, network.create_security_list,
        m.CreateSecurityListDetails(**common, display_name=NAME+'-ssh', vcn_id=vcn.id,
            ingress_security_rules=[m.IngressSecurityRule(protocol='6', source=source,
                tcp_options=m.TcpOptions(destination_port_range=m.PortRange(min=22, max=22)))],
            egress_security_rules=[m.EgressSecurityRule(protocol='all', destination='0.0.0.0/0')]), vcn_id=vcn.id)
    rules = security.ingress_security_rules
    if len(rules) != 1 or rules[0].protocol != '6' or rules[0].source != source or not rules[0].tcp_options or not rules[0].tcp_options.destination_port_range or (rules[0].tcp_options.destination_port_range.min, rules[0].tcp_options.destination_port_range.max) != (22, 22):
        raise RuntimeError('Existing network security rules do not match SSH-only access.')
    route = ensure('route', network.list_route_tables, network.create_route_table,
        m.CreateRouteTableDetails(**common, display_name=NAME+'-route', vcn_id=vcn.id,
            route_rules=[m.RouteRule(destination='0.0.0.0/0', destination_type='CIDR_BLOCK', network_entity_id=gateway.id)]), vcn_id=vcn.id)
    subnet = ensure('subnet', network.list_subnets, network.create_subnet,
        m.CreateSubnetDetails(**common, display_name=NAME+'-subnet', vcn_id=vcn.id, cidr_block='10.44.0.0/24',
            dns_label='hub', route_table_id=route.id, security_list_ids=[security.id], prohibit_public_ip_on_vnic=False), vcn_id=vcn.id)
    if subnet.security_list_ids != [security.id] or subnet.ipv6_cidr_blocks:
        raise RuntimeError('Subnet exposure differs from the approved configuration.')
    for ad, cpu, ram in candidates(report['plan'], report['availability_domains']):
        fresh = inspect.inspect_account()
        if (ad, cpu, ram) not in candidates(fresh['plan'], fresh['availability_domains']):
            raise RuntimeError('Available free allowance changed.')
        attempt = {'ad': ad, 'ocpus': cpu, 'memory_gb': ram, 'token': str(uuid.uuid4()), 'image_id': fresh['image']['id']}
        state['launch'] = attempt
        save(state)
        details = m.LaunchInstanceDetails(**common, display_name=NAME, availability_domain=ad,
            shape='VM.Standard.A1.Flex', shape_config=m.LaunchInstanceShapeConfigDetails(ocpus=cpu, memory_in_gbs=ram),
            source_details=m.InstanceSourceViaImageDetails(image_id=attempt['image_id'], boot_volume_size_in_gbs=50, boot_volume_vpus_per_gb=10),
            create_vnic_details=m.CreateVnicDetails(subnet_id=subnet.id, assign_public_ip=True, assign_ipv6_ip=False),
            metadata={'ssh_authorized_keys': pub})
        print(json.dumps({'attempt': {'ad': ad, 'ocpus': cpu, 'memory_gb': ram, 'boot_gb': 50}}), flush=True)
        try:
            vm = compute.launch_instance(details, opc_retry_token=attempt['token']).data
        except oci.exceptions.ServiceError as error:
            if not capacity_rejection(error):
                raise
            state['capacity_failures'].append(attempt)
            state.pop('launch')
            save(state)
            print(json.dumps({'capacity_unavailable': ad, 'ocpus': cpu}), flush=True)
            continue
        check_vm(vm, pub)
        state['instance_id'] = vm.id
        state.pop('launch')
        save(state)
        print(json.dumps({'created_new': True, 'instance_id': vm.id, 'state': vm.lifecycle_state}), flush=True)
        return
    print(json.dumps({'created_new': False, 'reason': 'All free A1 candidates rejected for host capacity; no paid fallback used.'}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    try:
        main(args.apply)
    except Exception as error:
        print(json.dumps({'ok': False, 'type': type(error).__name__,
            'detail': str(error) if isinstance(error, (ValueError, RuntimeError, FileNotFoundError)) else 'Oracle operation failed; inspect status/code and saved request.',
            'status': getattr(error, 'status', None), 'code': getattr(error, 'code', None)}))
        raise SystemExit(1)
