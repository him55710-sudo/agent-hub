terraform {
  required_version = ">= 1.13, < 2.0"

  required_providers {
    oci = {
      source  = "oracle/oci"
      version = "~> 9.14.0"
    }
  }
}

provider "oci" {
  auth                = "SecurityToken"
  config_file_profile = var.oci_profile
  region              = var.region
}

variable "oci_profile" {
  type    = string
  default = "KIRIO_US"
}

variable "region" {
  description = "US home region of the subscribed OCI tenancy."
  type        = string

  validation {
    condition     = can(regex("^us-[a-z0-9-]+-[0-9]+$", var.region))
    error_message = "Enter the OCI US home region, such as us-ashburn-1 or us-phoenix-1."
  }
}

variable "tenancy_ocid" {
  type = string
}

variable "compartment_ocid" {
  type = string
}

variable "availability_domain" {
  description = "Exact availability domain name shown for this tenancy in the selected region."
  type        = string
}

variable "admin_ssh_cidr" {
  description = "Administrator's public IPv4 address with a /32 prefix."
  type        = string

  validation {
    condition     = endswith(var.admin_ssh_cidr, "/32") && can(cidrnetmask(var.admin_ssh_cidr))
    error_message = "Enter one administrator IPv4 address as a /32 CIDR."
  }
}

variable "ssh_public_key" {
  description = "OpenSSH Ed25519 public key from the .pub file."
  type        = string

  validation {
    condition     = can(regex("^ssh-ed25519 [A-Za-z0-9+/=]+( [^\r\n]+)?$", trimspace(var.ssh_public_key)))
    error_message = "Supply one OpenSSH Ed25519 public key line."
  }
}

variable "ocpus" {
  type    = number
  default = 2

  validation {
    condition     = contains([1, 2], var.ocpus)
    error_message = "Choose 2 OCPUs for normal use or 1 OCPU for a capacity fallback."
  }
}

data "oci_identity_region_subscriptions" "current" {
  tenancy_id = var.tenancy_ocid
}

data "oci_identity_availability_domains" "current" {
  compartment_id = var.tenancy_ocid
}

data "oci_core_images" "ubuntu" {
  compartment_id           = var.compartment_ocid
  operating_system         = "Canonical Ubuntu"
  operating_system_version = "24.04"
  shape                    = "VM.Standard.A1.Flex"
  state                    = "AVAILABLE"
  sort_by                  = "TIMECREATED"
  sort_order               = "DESC"

  filter {
    name   = "display_name"
    values = ["^Canonical-Ubuntu-24\\.04(-Minimal)?-aarch64-"]
    regex  = true
  }
}

locals {
  name       = "kirio-agent-hub-us"
  ubuntu_ids = [for image in data.oci_core_images.ubuntu.images : image.id]
}

resource "oci_core_vcn" "kirio" {
  compartment_id = var.compartment_ocid
  display_name   = local.name
  cidr_blocks    = ["10.223.24.0/24"]
}

resource "oci_core_internet_gateway" "kirio" {
  compartment_id = var.compartment_ocid
  display_name   = local.name
  vcn_id         = oci_core_vcn.kirio.id
  enabled        = true
}

resource "oci_core_route_table" "kirio" {
  compartment_id = var.compartment_ocid
  display_name   = local.name
  vcn_id         = oci_core_vcn.kirio.id

  route_rules {
    destination       = "0.0.0.0/0"
    destination_type  = "CIDR_BLOCK"
    network_entity_id = oci_core_internet_gateway.kirio.id
  }
}

resource "oci_core_security_list" "kirio" {
  compartment_id = var.compartment_ocid
  display_name   = "${local.name}-admin-ssh"
  vcn_id         = oci_core_vcn.kirio.id

  ingress_security_rules {
    protocol    = "6"
    source      = var.admin_ssh_cidr
    source_type = "CIDR_BLOCK"
    stateless   = false

    tcp_options {
      min = 22
      max = 22
    }
  }

  egress_security_rules {
    protocol         = "all"
    destination      = "0.0.0.0/0"
    destination_type = "CIDR_BLOCK"
    stateless        = false
  }
}

resource "oci_core_subnet" "kirio" {
  compartment_id             = var.compartment_ocid
  display_name               = local.name
  vcn_id                     = oci_core_vcn.kirio.id
  cidr_block                 = "10.223.24.0/27"
  route_table_id             = oci_core_route_table.kirio.id
  security_list_ids          = [oci_core_security_list.kirio.id]
  prohibit_public_ip_on_vnic = false
}

resource "oci_core_instance" "kirio" {
  availability_domain = var.availability_domain
  compartment_id      = var.compartment_ocid
  display_name        = local.name
  shape               = "VM.Standard.A1.Flex"

  shape_config {
    ocpus         = var.ocpus
    memory_in_gbs = var.ocpus == 2 ? 12 : 8
  }

  source_details {
    source_type             = "image"
    source_id               = try(local.ubuntu_ids[0], null)
    boot_volume_size_in_gbs = 50
    boot_volume_vpus_per_gb = 10
  }

  create_vnic_details {
    subnet_id        = oci_core_subnet.kirio.id
    assign_public_ip = true
    assign_ipv6ip    = false
  }

  metadata = { ssh_authorized_keys = trimspace(var.ssh_public_key) }

  lifecycle {
    # A newly published Ubuntu image should not replace a deployed worker and its boot disk.
    ignore_changes = [source_details[0].source_id]

    precondition {
      condition = anytrue([
        for subscription in data.oci_identity_region_subscriptions.current.region_subscriptions :
        subscription.is_home_region && subscription.region_name == var.region
      ])
      error_message = "OCI must confirm that this is the tenancy's home region for Always Free compute."
    }

    precondition {
      condition = contains([
        for domain in data.oci_identity_availability_domains.current.availability_domains : domain.name
      ], var.availability_domain)
      error_message = "Use an availability domain reported for this tenancy in the selected region."
    }

    precondition {
      condition     = length(local.ubuntu_ids) > 0
      error_message = "No public Canonical Ubuntu 24.04 ARM64 image compatible with Ampere A1 was found."
    }
  }
}

output "ssh_target" {
  description = "OpenSSH user and address for the instance."
  value       = "ubuntu@${oci_core_instance.kirio.public_ip}"
}
