import importlib.util
from pathlib import Path
import unittest
spec=importlib.util.spec_from_file_location('phoenix',Path(__file__).with_name('Inspect-Phoenix.py'))
phoenix=importlib.util.module_from_spec(spec)
spec.loader.exec_module(phoenix)

class PhoenixBudget(unittest.TestCase):
    def test_empty_account_uses_only_current_free_allowance(self):
        plan=phoenix.free_plan('us-phoenix-1',[],0,0)
        self.assertEqual((plan['ocpus'],plan['memory_gb'],plan['boot_volume_gb']),(2,12,50))
    def test_wrong_home_region_is_rejected(self):
        with self.assertRaises(ValueError):phoenix.free_plan('ap-tokyo-1',[],0,0)
    def test_remaining_a1_allowance_is_respected(self):
        row={'state':'RUNNING','shape':'VM.Standard.A1.Flex','ocpus':1,'memory_gb':6}
        self.assertEqual(phoenix.free_plan('us-phoenix-1',[row],50,0)['ocpus'],1)
        with self.assertRaises(ValueError):phoenix.free_plan('us-phoenix-1',[row,row],100,0)
    def test_disks_count_even_if_not_attached(self):
        with self.assertRaises(ValueError):phoenix.free_plan('us-phoenix-1',[],100,51)
        self.assertEqual(phoenix.free_plan('us-phoenix-1',[],100,50)['existing_storage_gb'],150)
    def test_terminated_compute_does_not_release_its_disk_budget(self):
        row={'state':'TERMINATED','shape':'VM.Standard.A1.Flex','ocpus':2,'memory_gb':12}
        self.assertEqual(phoenix.free_plan('us-phoenix-1',[row],50,0)['ocpus'],2)
        with self.assertRaises(ValueError):phoenix.free_plan('us-phoenix-1',[row],200,0)
    def test_terminating_compute_still_counts(self):
        row={'state':'TERMINATING','shape':'VM.Standard.A1.Flex','ocpus':2,'memory_gb':12}
        with self.assertRaises(ValueError):phoenix.free_plan('us-phoenix-1',[row],50,0)

if __name__=='__main__':unittest.main()
