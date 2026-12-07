"""Read-only, account-wide checks before allocating the requested free Phoenix VM."""
from datetime import datetime, timezone
import json
import os
import re
from pathlib import Path
import sys
import oci

REGION = 'us-phoenix-1'
BASE = Path(os.environ['LOCALAPPDATA']) / 'Agent Hub' / 'oci-phoenix'
# Resources being deleted still consume allowance until Oracle confirms deletion.
TERMINAL = {'TERMINATED'}

def all_rows(call, *args, **kwargs):
    return oci.pagination.list_call_get_all_results(call, *args, **kwargs).data

def session():
    pointer = json.loads((BASE / 'session-config.json').read_text(encoding='utf-8'))
    cfg = oci.config.from_file(pointer['config'], pointer['profile'])
    if cfg['region'] != REGION:
        raise RuntimeError('The authenticated profile is not Phoenix.')
    token = Path(cfg['security_token_file']).read_text().strip()
    signer = oci.auth.signers.SecurityTokenSigner(token, oci.signer.load_private_key_from_file(cfg['key_file']))
    return cfg, signer

def free_plan(home_region, instances, boot_gb, block_gb):
    if home_region != REGION:
        raise ValueError('Phoenix must be this account\'s home region for Always Free compute.')
    live = [row for row in instances if row['state'] not in TERMINAL]
    ocpus = sum(row.get('ocpus', 0) for row in live if row['shape'] == 'VM.Standard.A1.Flex')
    memory = sum(row.get('memory_gb', 0) for row in live if row['shape'] == 'VM.Standard.A1.Flex')
    if boot_gb + block_gb + 50 > 200:
        raise ValueError('A 50 GB boot disk would exceed the free 200 GB storage ceiling.')
    for cpu, ram in [(2, 12), (1, 6)]:
        if ocpus + cpu <= 2 and memory + ram <= 12:
            return {'shape':'VM.Standard.A1.Flex', 'ocpus':cpu, 'memory_gb':ram,
                    'boot_volume_gb':50, 'boot_volume_vpus_per_gb':10,
                    'existing_a1_ocpus':ocpus, 'existing_a1_memory_gb':memory,
                    'existing_storage_gb':boot_gb + block_gb}
    raise ValueError('No sufficient Always Free A1 allowance remains; no paid shape is permitted.')

def inspect_account():
    cfg, signer = session()
    options = {'signer':signer, 'retry_strategy':oci.retry.NoneRetryStrategy(), 'timeout':(10, 40)}
    identity = oci.identity.IdentityClient(cfg, **options)
    compute = oci.core.ComputeClient(cfg, **options)
    block = oci.core.BlockstorageClient(cfg, **options)
    tenancy = identity.get_tenancy(cfg['tenancy']).data
    subscriptions = all_rows(identity.list_region_subscriptions, tenancy.id)
    home = next((row.region_name for row in subscriptions if row.is_home_region), None)
    if home != REGION:
        raise ValueError('Authenticated tenancy home region is '+str(home)+', not Phoenix. No resources changed.')
    compartments = [tenancy.id] + [row.id for row in all_rows(identity.list_compartments, tenancy.id,
        compartment_id_in_subtree=True, access_level='ANY') if row.lifecycle_state == 'ACTIVE']
    ads = all_rows(identity.list_availability_domains, tenancy.id)
    instances, volumes = [], []
    for compartment in compartments:
        for row in all_rows(compute.list_instances, compartment):
            instances.append({'id':row.id,'name':row.display_name,'state':row.lifecycle_state,
                'shape':row.shape,'ocpus':getattr(row.shape_config,'ocpus',0),
                'memory_gb':getattr(row.shape_config,'memory_in_gbs',0),'compartment':compartment})
        for row in all_rows(block.list_volumes, compartment):
            if row.lifecycle_state not in TERMINAL:
                volumes.append({'id':row.id,'kind':'block','gb':row.size_in_gbs,'state':row.lifecycle_state})
        for ad in ads:
            for row in all_rows(block.list_boot_volumes, ad.name, compartment):
                if row.lifecycle_state not in TERMINAL:
                    volumes.append({'id':row.id,'kind':'boot','gb':row.size_in_gbs,'state':row.lifecycle_state})
    plan = free_plan(home, instances, sum(v['gb'] for v in volumes if v['kind']=='boot'),
                     sum(v['gb'] for v in volumes if v['kind']=='block'))
    images = all_rows(compute.list_images, tenancy.id, operating_system='Canonical Ubuntu',
        operating_system_version='24.04', shape=plan['shape'], sort_by='TIMECREATED', sort_order='DESC')
    images = [row for row in images if row.lifecycle_state=='AVAILABLE' and
              re.match(r'^Canonical-Ubuntu-24\.04-(?:Minimal-)?aarch64-', row.display_name) and not row.compartment_id]
    if not images:
        raise ValueError('A compatible Oracle platform Ubuntu 24.04 ARM64 image was not verified.')
    image = images[0]
    report = {'at':datetime.now(timezone.utc).isoformat(), 'tenancy':tenancy.id, 'tenancy_name':tenancy.name,
        'home_region':home, 'region':REGION, 'compartments':compartments, 'availability_domains':[row.name for row in ads],
        'instances':instances, 'volumes':volumes, 'plan':plan,
        'image':{'id':image.id,'name':image.display_name}, 'created_resources':False}
    (BASE/'preflight.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
    return report

def main():
    report = inspect_account()
    print(json.dumps({key:report[key] for key in ['tenancy_name','home_region','availability_domains','plan','image','created_resources']},indent=2))

if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        # SDK error strings may contain request metadata; keep authentication material out of logs.
        print(json.dumps({'ok':False,'type':type(error).__name__,
            'detail':str(error) if isinstance(error,(ValueError,RuntimeError,FileNotFoundError)) else 'OCI inspection failed; review status/code.',
            'status':getattr(error,'status',None),'code':getattr(error,'code',None)}))
        sys.exit(1)
