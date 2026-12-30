import {
  ENTITY_TYPES,
  INDIAN_STATES,
  ORG_PLANS,
  TEMP_PRESETS,
  USER_ROLES
} from "../../utils/coldChainApi";

export function buildLoginFormSchema({ authMode }) {
  return {
    layout: "stack",
    fields: [
      {
        name: "name",
        label: "Full Name *",
        type: "text",
        required: true,
        placeholder: "Your full name",
        visibleWhen: () => authMode !== "login"
      },
      {
        name: "phone",
        label: "Phone (+91)",
        type: "tel",
        placeholder: "+91 9800000000",
        visibleWhen: () => authMode !== "login"
      },
      {
        name: "email",
        label: "Email *",
        type: "email",
        required: true,
        placeholder: "you@company.com"
      },
      {
        name: "password",
        label: `Password * ${authMode !== "login" ? "(min 6 chars)" : ""}`,
        type: "password",
        required: true,
        showToggle: true,
        minLength: authMode !== "login" ? 6 : undefined,
        placeholder: "••••••••"
      },
      {
        name: "org_key",
        label: "Organization Key (org_...) *",
        type: "text",
        required: true,
        placeholder: "org_...",
        visibleWhen: () => authMode === "join"
      },
      {
        name: "org_name",
        label: "Organization Name *",
        type: "text",
        required: true,
        placeholder: "e.g. Acme Pharma Pvt Ltd",
        visibleWhen: () => authMode === "register"
      },
      {
        type: "row",
        key: "login-org-row",
        visibleWhen: () => authMode === "register",
        fields: [
          {
            name: "plan_tier",
            label: "Plan",
            type: "select",
            options: ORG_PLANS
          },
          {
            name: "billing_state",
            label: "State",
            type: "select",
            options: INDIAN_STATES
          }
        ]
      },
      {
        name: "remember",
        label: "Keep me signed in on this device",
        type: "checkbox"
      }
    ]
  };
}

export function buildAuthModalFormSchema({ authMode }) {
  return {
    layout: "stack",
    fields: [
      {
        name: "name",
        label: "Full Name *",
        type: "text",
        required: true,
        placeholder: "Full name",
        visibleWhen: () => authMode === "register"
      },
      {
        name: "phone",
        label: "Phone (+91)",
        type: "tel",
        placeholder: "+91 9876543210",
        visibleWhen: () => authMode === "register"
      },
      {
        name: "email",
        label: "Work Email *",
        type: "email",
        required: true,
        placeholder: "name@pharmacy.in"
      },
      {
        name: "password",
        label: `Password * ${authMode === "register" ? "(min 6 chars)" : ""}`,
        type: "password",
        required: true,
        minLength: authMode === "register" ? 6 : undefined,
        placeholder: "••••••••"
      },
      {
        name: "org_name",
        label: "Organization Name (optional — creates tenant)",
        type: "text",
        placeholder: "e.g. Acme Pharma Pvt Ltd",
        visibleWhen: () => authMode === "register"
      },
      {
        type: "row",
        key: "modal-org-row",
        visibleWhen: (v) =>
          authMode === "register" && Boolean(String(v.org_name || "").trim()),
        fields: [
          {
            name: "plan_tier",
            label: "Plan",
            type: "select",
            options: ORG_PLANS
          },
          {
            name: "billing_state",
            label: "State",
            type: "select",
            options: INDIAN_STATES
          }
        ]
      }
    ]
  };
}

export function buildOrgFormSchema({ layout = "stack", splitRows = false } = {}) {
  const planField = {
    name: "plan_tier",
    label: "Plan Tier",
    type: "select",
    options: ORG_PLANS
  };
  const stateField = {
    name: "billing_state",
    label: "Billing State",
    type: "select",
    options: INDIAN_STATES
  };
  const gstinField = {
    name: "gstin",
    label: "GSTIN (optional)",
    type: "text",
    maxLength: 15,
    placeholder: "29ABCDE1234F1Z5"
  };
  const emailField = {
    name: "contact_email",
    label: splitRows ? "Contact Email (optional)" : "Admin Email",
    type: "email",
    placeholder: splitRows ? "ops@company.com" : "ops@company.in"
  };

  return {
    layout,
    fields: [
      {
        name: "name",
        label: "Organization Name *",
        type: "text",
        required: true,
        placeholder: "e.g. Acme Pharma Group"
      },
      ...(splitRows
        ? [
            { type: "row", key: "org-plan-state", fields: [planField, stateField] },
            { type: "row", key: "org-gstin-email", fields: [gstinField, emailField] }
          ]
        : [planField, stateField, gstinField, emailField])
    ]
  };
}

export function buildEntityFormSchema({
  orgs,
  scopedOrgId,
  canManageOrgs,
  onOpenCreateOrg
}) {
  return {
    layout: "stack",
    fields: [
      {
        name: "org_id",
        label: "Organization *",
        type: "select",
        required: true,
        disabled: Boolean(scopedOrgId),
        emptyOption: orgs.length
          ? "Select an organization..."
          : "No organizations created yet",
        options: orgs.map((org) => ({ value: org.$id, label: org.name })),
        inlineAction:
          canManageOrgs && !scopedOrgId
            ? {
                label: "+ New Org",
                title: "Create a new Organization",
                onClick: onOpenCreateOrg
              }
            : null
      },
      {
        name: "name",
        label: "Entity Name *",
        type: "text",
        required: true,
        placeholder: "e.g. City Warehouse #1"
      },
      {
        name: "entity_type",
        label: "Entity Type *",
        type: "select",
        options: ENTITY_TYPES
      },
      {
        type: "row",
        key: "entity-location-row",
        fields: [
          {
            name: "city",
            label: "City",
            type: "text",
            placeholder: "Bengaluru"
          },
          {
            name: "pincode",
            label: "Pincode",
            type: "text",
            maxLength: 6,
            placeholder: "560038"
          }
        ]
      },
      {
        name: "state",
        label: "State",
        type: "select",
        options: INDIAN_STATES
      },
      {
        type: "row",
        key: "entity-contact-row",
        fields: [
          {
            name: "contact_name",
            label: "Contact Name",
            type: "text",
            placeholder: "Ramesh Kumar"
          },
          {
            name: "contact_phone",
            label: "Phone (+91)",
            type: "tel",
            placeholder: "+91 9876543210"
          }
        ]
      },
      {
        name: "license_number",
        label: "Drug License / FSSAI No. (optional)",
        type: "text",
        placeholder: "KA-B2-20B-123456"
      }
    ]
  };
}

export function buildBridgeFormSchema({
  entities,
  users,
  latestMasterCreds,
  backendUrl
}) {
  const cleanBackend = String(backendUrl || "").replace(/\/+$/, "");
  return {
    layout: "stack",
    fields: [
      {
        name: "entity_id",
        label: "Parent Entity *",
        type: "select",
        required: true,
        emptyOption: "Select an entity...",
        options: entities.map((ent) => ({
          value: ent.$id,
          label: `${ent.name}${ent.city ? ` (${ent.city})` : ""}`
        }))
      },
      {
        name: "user_id",
        label: "Link to User (optional)",
        type: "select",
        emptyOption: "Unassigned",
        options: (users || []).map((u) => ({
          value: u.$id,
          label: `${u.name} (${USER_ROLES[u.role]?.label || u.role})`
        }))
      },
      {
        name: "name",
        label: "Bridge Name *",
        type: "text",
        required: true,
        placeholder: "e.g. Main Chiller Bridge"
      },
      {
        name: "device_uid",
        label: "Bridge UID / MAC (blank = auto)",
        type: "text",
        placeholder: "BRG-AABBCC1122"
      },
      {
        type: "row",
        key: "bridge-config-row",
        fields: [
          {
            name: "hardware_type",
            label: "Bridge Tier",
            type: "select",
            options: [
              { value: "bridge", label: "Standard Bridge" },
              { value: "bridge-pro", label: "Pro Bridge" }
            ]
          },
          {
            name: "scan_interval_sec",
            label: "Scan Interval",
            type: "select",
            parse: Number,
            options: [
              { value: 30, label: "30 sec" },
              { value: 60, label: "60 sec" },
              { value: 120, label: "2 min" },
              { value: 300, label: "5 min" }
            ]
          }
        ]
      },
      {
        type: "codebox",
        key: "bridge-creds-box",
        visibleWhen: () => Boolean(latestMasterCreds),
        text: () =>
          `bridge_uid: ${latestMasterCreds.device_uid}\ndevice_secret: ${latestMasterCreds.device_secret}\nconfig_url: ${cleanBackend}/coldchain/bridge/config?device_uid=${latestMasterCreds.device_uid}`
      }
    ]
  };
}

export function buildBeaconFormSchema({
  masters,
  entityMap,
  users,
  latestMasterCreds,
  backendUrl
}) {
  const cleanBackend = String(backendUrl || "").replace(/\/+$/, "");
  return {
    layout: "stack",
    fields: [
      {
        type: "codebox",
        key: "beacon-bridge-ready",
        visibleWhen: () => Boolean(latestMasterCreds),
        text: () =>
          `Bridge Ready — ${latestMasterCreds.name} (${latestMasterCreds.device_uid})\ndevice_secret: ${latestMasterCreds.device_secret}\nconfig_url: ${cleanBackend}/coldchain/bridge/config?device_uid=${latestMasterCreds.device_uid}`
      },
      {
        name: "master_id",
        label: "Assigned Bridge *",
        type: "select",
        required: true,
        emptyOption: "Select a Bridge...",
        options: masters.map((mst) => {
          const ent = entityMap[mst.entity_id];
          return {
            value: mst.$id,
            label: `${mst.name} (${mst.device_uid})${ent ? ` — ${ent.name}` : ""}`
          };
        })
      },
      {
        name: "user_id",
        label: "Link to User (optional, defaults to Bridge user)",
        type: "select",
        emptyOption: "Inherit from Bridge / Unassigned",
        options: (users || []).map((u) => ({
          value: u.$id,
          label: `${u.name} (${USER_ROLES[u.role]?.label || u.role})`
        }))
      },
      {
        name: "name",
        label: "Beacon Label *",
        type: "text",
        required: true,
        placeholder: "e.g. Insulin Fridge #1"
      },
      {
        name: "mac_address",
        label: "Beacon BLE MAC *",
        type: "text",
        required: true,
        placeholder: "A4:C1:38:11:22:33"
      },
      {
        name: "presetId",
        label: "ThermaRex Range Presets",
        type: "presets",
        options: TEMP_PRESETS,
        onSelect: (preset) => ({
          presetId: preset.id,
          zone_name: preset.zone,
          min_temp_c: preset.min,
          max_temp_c: preset.max
        })
      },
      {
        name: "zone_name",
        label: "Zone Name",
        type: "text"
      },
      {
        type: "row",
        key: "beacon-threshold-row",
        fields: [
          {
            name: "min_temp_c",
            label: "Min °C",
            type: "number",
            step: "0.5",
            required: true,
            onValueChange: (val) => ({ presetId: "custom", min_temp_c: val })
          },
          {
            name: "max_temp_c",
            label: "Max °C",
            type: "number",
            step: "0.5",
            required: true,
            onValueChange: (val) => ({ presetId: "custom", max_temp_c: val })
          }
        ]
      }
    ]
  };
}

export function buildTeamUserFormSchema({
  isDeveloper,
  isAdmin,
  isSupervisor,
  orgs,
  entities,
  scopedOrgId,
  activeOrgId
}) {
  const roleOptions = [];
  if (isDeveloper) {
    roleOptions.push({ value: "developer", label: "Developer (All Orgs)" });
  }
  if (isDeveloper || isAdmin) {
    roleOptions.push(
      { value: "admin", label: "Org Admin (All Entities in Org)" },
      { value: "supervisor", label: "Supervisor (Single Entity)" }
    );
  }
  roleOptions.push({ value: "user", label: "User (Monitor & Logs)" });

  return {
    layout: "grid",
    fields: [
      {
        name: "name",
        label: "Full Name *",
        type: "text",
        required: true,
        placeholder: "e.g. Suresh Verma"
      },
      {
        name: "email",
        label: "Email *",
        type: "email",
        required: true,
        placeholder: "user@org.in"
      },
      {
        name: "password",
        label: "Password (min 6 chars) *",
        type: "password",
        required: true,
        minLength: 6,
        placeholder: "••••••••"
      },
      {
        name: "role",
        label: "Role *",
        type: "select",
        disabled: isSupervisor,
        options: roleOptions
      },
      {
        name: "org_id",
        label: "Organization *",
        type: "select",
        required: true,
        emptyOption: "Select Organization...",
        options: orgs.map((o) => ({ value: o.$id, label: o.name })),
        visibleWhen: (v) => isDeveloper && v.role !== "developer",
        onValueChange: (val) => ({ org_id: val, entity_id: "" })
      },
      {
        name: "entity_id",
        label: (v) =>
          `Linked Entity ${v.role === "supervisor" ? "*" : "(optional)"}`,
        type: "select",
        required: (v) => v.role === "supervisor",
        emptyOption: (v) =>
          v.role === "supervisor" ? "Select Entity..." : "All Entities in Org",
        visibleWhen: (v) =>
          !isSupervisor && (v.role === "supervisor" || v.role === "user"),
        options: (v) => {
          const selectedOrg = scopedOrgId || v.org_id || activeOrgId;
          return entities
            .filter((ent) => !selectedOrg || ent.org_id === selectedOrg)
            .map((ent) => ({
              value: ent.$id,
              label: `${ent.name}${ent.city ? ` (${ent.city})` : ""}`
            }));
        }
      }
    ]
  };
}

export function buildBackendSettingsSchema() {
  return {
    layout: "stack",
    fields: [
      {
        name: "backendUrl",
        label: "Appwrite Function Base URL",
        type: "url",
        required: true,
        placeholder: "https://monitorx.sgp.appwrite.run"
      },
      {
        name: "sandboxMode",
        label: "Mode",
        type: "select",
        format: (val) => (val ? "sandbox" : "live"),
        parse: (val) => val === "sandbox",
        options: [
          { value: "live", label: "Live Appwrite Backend" },
          { value: "sandbox", label: "Local Browser Sandbox" }
        ]
      },
      {
        name: "orgKey",
        label: "Organization Key (x-org-key, optional tenant lock)",
        type: "password",
        placeholder: "org_... (leave blank for signed-in developer)"
      },
      {
        name: "readSecret",
        label: "Read Secret (optional, if READ_SECRET is set)",
        type: "password"
      },
      {
        name: "deviceSecret",
        label: "Global Bridge Secret (optional, for Test Ping fallback)",
        type: "password"
      }
    ]
  };
}

export function buildProfileFormSchema() {
  return {
    layout: "stack",
    fields: [
      {
        type: "row",
        key: "profile-row",
        fields: [
          {
            name: "name",
            label: "Full Name *",
            type: "text",
            required: true
          },
          {
            name: "phone",
            label: "Phone (+91)",
            type: "tel"
          }
        ]
      }
    ]
  };
}

export function buildPasswordFormSchema() {
  return {
    layout: "stack",
    fields: [
      {
        name: "current_password",
        label: "Current Password *",
        type: "password",
        required: true
      },
      {
        type: "row",
        key: "pw-confirm-row",
        fields: [
          {
            name: "new_password",
            label: "New Password (min 6 chars) *",
            type: "password",
            required: true,
            minLength: 6
          },
          {
            name: "confirm_password",
            label: "Confirm New Password *",
            type: "password",
            required: true,
            minLength: 6
          }
        ]
      }
    ]
  };
}

export function buildResetPasswordSchema() {
  return {
    layout: "stack",
    fields: [
      {
        name: "new_password",
        label: "New Password (min 6 chars) *",
        type: "password",
        required: true,
        minLength: 6,
        placeholder: "••••••••"
      }
    ]
  };
}
