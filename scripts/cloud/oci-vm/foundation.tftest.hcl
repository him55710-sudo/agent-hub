mock_provider "oci" {
  override_during = plan

  mock_data "oci_identity_region_subscriptions" {
    defaults = { region_subscriptions = [{ region_name = "us-ashburn-1", is_home_region = true }] }
  }
  mock_data "oci_identity_availability_domains" {
    defaults = { availability_domains = [{ name = "TEST:US-ASHBURN-AD-1" }] }
  }
  mock_data "oci_core_images" {
    defaults = { images = [{ id = "ocid1.image.oc1.iad.test" }] }
  }
}

variables {
  region              = "us-ashburn-1"
  tenancy_ocid        = "ocid1.tenancy.oc1..test"
  compartment_ocid    = "ocid1.compartment.oc1..test"
  availability_domain = "TEST:US-ASHBURN-AD-1"
  admin_ssh_cidr      = "203.0.113.7/32"
  ssh_public_key      = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA test"
}

run "plans_single_free_shape_with_private_runtime_ports" {
  command = plan

  assert {
    condition = (
      oci_core_instance.kirio.shape == "VM.Standard.A1.Flex" &&
      tonumber(oci_core_instance.kirio.shape_config[0].ocpus) == 2 &&
      tonumber(oci_core_instance.kirio.shape_config[0].memory_in_gbs) == 12 &&
      tonumber(oci_core_instance.kirio.source_details[0].boot_volume_size_in_gbs) == 50 &&
      tonumber(oci_core_instance.kirio.source_details[0].boot_volume_vpus_per_gb) == 10 &&
      !oci_core_instance.kirio.create_vnic_details[0].assign_ipv6ip
    )
    error_message = "The VM must stay within the configured A1 and boot volume profile."
  }

  assert {
    condition = length(oci_core_security_list.kirio.ingress_security_rules) == 1 && alltrue([
      for rule in oci_core_security_list.kirio.ingress_security_rules :
      rule.source == "203.0.113.7/32" && rule.protocol == "6" &&
      one(rule.tcp_options).min == 22 && one(rule.tcp_options).max == 22
    ])
    error_message = "The only inbound rule must allow SSH from the administrator's IPv4 address."
  }
}

run "plans_smaller_allocation" {
  command = plan

  variables {
    ocpus = 1
  }

  assert {
    condition = (
      tonumber(oci_core_instance.kirio.shape_config[0].ocpus) == 1 &&
      tonumber(oci_core_instance.kirio.shape_config[0].memory_in_gbs) == 8
    )
    error_message = "The capacity fallback must use 1 OCPU and 8 GB."
  }
}

run "rejects_region_that_is_not_home" {
  command = plan

  override_data {
    target          = data.oci_identity_region_subscriptions.current
    override_during = plan
    values          = { region_subscriptions = [{ region_name = "us-ashburn-1", is_home_region = false }] }
  }

  expect_failures = [oci_core_instance.kirio]
}

run "rejects_open_ssh" {
  command = plan

  variables {
    admin_ssh_cidr = "0.0.0.0/0"
  }

  expect_failures = [var.admin_ssh_cidr]
}
