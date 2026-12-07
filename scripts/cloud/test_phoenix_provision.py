import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest
import oci

spec = importlib.util.spec_from_file_location('provision', Path(__file__).with_name('Provision-Phoenix.py'))
provision = importlib.util.module_from_spec(spec)
spec.loader.exec_module(provision)


class PhoenixProvision(unittest.TestCase):
    def test_only_free_candidates_across_verified_domains(self):
        rows = provision.candidates({'existing_a1_ocpus': 0, 'existing_a1_memory_gb': 0}, ['AD-1', 'AD-2', 'AD-3'])
        self.assertEqual(len(rows), 6)
        self.assertEqual(rows[:3], [('AD-1', 2, 12), ('AD-2', 2, 12), ('AD-3', 2, 12)])
        self.assertTrue(all(cpu <= 2 and ram <= 12 for _, cpu, ram in rows))

    def test_existing_allocation_limits_fallback(self):
        self.assertEqual(provision.candidates({'existing_a1_ocpus': 1, 'existing_a1_memory_gb': 6}, ['AD-1']), [('AD-1', 1, 6)])
        self.assertEqual(provision.candidates({'existing_a1_ocpus': 2, 'existing_a1_memory_gb': 12}, ['AD-1']), [])

    def test_only_explicit_capacity_rejection_allows_another_launch(self):
        capacity = oci.exceptions.ServiceError(500, 'InternalError', {}, 'Out of host capacity.')
        timeout = oci.exceptions.ServiceError(500, 'InternalError', {}, 'Request timed out.')
        self.assertTrue(provision.capacity_rejection(capacity))
        self.assertFalse(provision.capacity_rejection(timeout))
        self.assertFalse(provision.capacity_rejection(TimeoutError()))

    def test_unowned_or_duplicate_resource_is_never_adopted(self):
        row = SimpleNamespace(display_name='autoss-phoenix-vcn', lifecycle_state='AVAILABLE', freeform_tags={})
        with self.assertRaises(RuntimeError): provision.owned([row], row.display_name)
        row.freeform_tags = provision.TAG
        self.assertIs(provision.owned([row], row.display_name), row)
        with self.assertRaises(RuntimeError): provision.owned([row, row], row.display_name)

    def test_paid_shape_or_foreign_key_stops_recovery(self):
        vm = SimpleNamespace(shape='VM.Standard.A1.Flex', shape_config=SimpleNamespace(ocpus=2, memory_in_gbs=12), metadata={'ssh_authorized_keys': 'ssh-ed25519 test'})
        provision.check_vm(vm, 'ssh-ed25519 test')
        with self.assertRaises(RuntimeError): provision.check_vm(vm, 'ssh-ed25519 another')
        vm.shape_config.ocpus = 4
        with self.assertRaises(RuntimeError): provision.check_vm(vm, 'ssh-ed25519 test')


if __name__ == '__main__': unittest.main()
