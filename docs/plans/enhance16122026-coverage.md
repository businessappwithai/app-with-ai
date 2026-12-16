# Dictionary coverage

Columns marked **constant** carry one value (or none) across every seeded row:
the model has no way to state them.

## sys_table (88 rows)

| Column | Distinct | Verdict | Sample |
|---|---|---|---|
| table_name | 88 | varies | bus_account |
| name | 88 | varies | ACCOUNT |
| description | 88 | varies | Operational Account record used by hospi |
| icon | 0 | **constant** | ∅ |
| access_level | 1 | **constant** | A |
| is_view | 1 | **constant** | false |
| is_document | 1 | **constant** | false |
| is_high_volume | 1 | **constant** | false |
| is_changelog | 1 | **constant** | true |
| replication_type | 0 | **constant** | ∅ |
| sys_window_id | 72 | varies | 04fe6256-a546-40bc-8faf-1af383022d41 |
| po_window_id | 0 | **constant** | ∅ |
| is_active | 1 | **constant** | true |
| sys_category_id | 17 | varies | 0dd2c120-59eb-475c-80c4-aa1b029cf43a |
| allowed_roles | 21 | varies | {Accountant,Admin,Administrator,Auditor, |

## sys_column (1520 rows)

| Column | Distinct | Verdict | Sample |
|---|---|---|---|
| sys_table_id | 88 | varies | 01215786-7528-432d-bc5e-edb9c0b12622 |
| column_name | 577 | varies | abha_number |
| name | 577 | varies | ACCOUNT |
| description | 583 | varies | Business-effective date or time used for |
| sys_reference_id | 143 | varies | 10 |
| sys_val_rule_id | 0 | **constant** | ∅ |
| field_length | 0 | **constant** | ∅ |
| default_value | 0 | **constant** | ∅ |
| value_min | 0 | **constant** | ∅ |
| value_max | 0 | **constant** | ∅ |
| is_key | 1 | **constant** | false |
| is_parent | 2 | varies | false |
| is_mandatory | 2 | varies | false |
| is_updateable | 2 | varies | false |
| is_identifier | 2 | varies | false |
| is_selection_column | 2 | varies | false |
| is_translated | 1 | **constant** | false |
| is_encrypted | 1 | **constant** | false |
| is_allow_logging | 2 | varies | false |
| is_allow_copy | 2 | varies | false |
| seq_no | 31 | varies | 10 |
| callout | 0 | **constant** | ∅ |
| read_only_logic | 0 | **constant** | ∅ |
| mandatory_logic | 0 | **constant** | ∅ |
| format_pattern | 0 | **constant** | ∅ |
| is_active | 1 | **constant** | true |
| allowed_roles | 21 | varies | {Accountant,Admin,Administrator,Auditor, |
| computed_kind | 0 | **constant** | ∅ |
| computed_expression | 0 | **constant** | ∅ |

## sys_window (80 rows)

| Column | Distinct | Verdict | Sample |
|---|---|---|---|
| name | 80 | varies | ACCOUNT |
| description | 80 | varies | /admin/access-controls |
| help | 80 | varies | Business rules and workflows in one plac |
| window_type | 1 | **constant** | M |
| is_sales_transaction | 1 | **constant** | false |
| is_default | 1 | **constant** | true |
| where_clause | 0 | **constant** | ∅ |
| order_by_clause | 1 | **constant** | updated_at DESC |
| is_active | 1 | **constant** | true |
| allowed_roles | 22 | varies | {Accountant,Admin,Administrator,Auditor, |
| icon | 8 | varies | app-window |

## sys_tab (88 rows)

| Column | Distinct | Verdict | Sample |
|---|---|---|---|
| sys_window_id | 72 | varies | 04fe6256-a546-40bc-8faf-1af383022d41 |
| sys_table_id | 88 | varies | 01215786-7528-432d-bc5e-edb9c0b12622 |
| name | 88 | varies | ACCOUNT |
| description | 0 | **constant** | ∅ |
| help | 88 | varies | Operational Account record used by hospi |
| tab_level | 2 | varies | 0 |
| seq_no | 2 | varies | 10 |
| is_single_row | 1 | **constant** | true |
| has_tree | 1 | **constant** | false |
| is_info_tab | 1 | **constant** | false |
| is_translation_tab | 1 | **constant** | false |
| is_read_only | 1 | **constant** | false |
| is_insert_record | 1 | **constant** | true |
| is_advanced_tab | 1 | **constant** | false |
| parent_column_id | 0 | **constant** | ∅ |
| link_column_id | 16 | varies | 0a44ebdb-b431-4ea6-b77d-a854fc981861 |
| order_by_clause | 0 | **constant** | ∅ |
| where_clause | 0 | **constant** | ∅ |
| display_logic | 0 | **constant** | ∅ |
| read_only_logic | 0 | **constant** | ∅ |
| commit_warning | 0 | **constant** | ∅ |
| is_active | 1 | **constant** | true |
| allowed_roles | 21 | varies | {Accountant,Admin,Administrator,Auditor, |

## sys_field (1520 rows)

| Column | Distinct | Verdict | Sample |
|---|---|---|---|
| sys_tab_id | 88 | varies | 009268c1-7222-419b-ab52-44c064c2a81d |
| sys_column_id | 1520 | varies | 00003d30-bf99-4025-a454-885722ddd369 |
| sys_field_group_id | 403 | varies | 01184f9a-7bda-4eb4-b7b2-f258c8e367af |
| name | 577 | varies | ACCOUNT |
| description | 0 | **constant** | ∅ |
| help | 726 | varies | Business-effective date or time used for |
| seq_no | 31 | varies | 10 |
| seq_no_grid | 31 | varies | 10 |
| display_length | 0 | **constant** | ∅ |
| column_span | 2 | varies | 1 |
| num_lines | 0 | **constant** | ∅ |
| is_displayed | 1 | **constant** | true |
| is_displayed_grid | 2 | varies | false |
| is_read_only | 2 | varies | false |
| is_encrypted | 1 | **constant** | false |
| is_same_line | 2 | varies | false |
| is_heading | 1 | **constant** | false |
| is_field_only | 1 | **constant** | false |
| display_logic | 0 | **constant** | ∅ |
| read_only_logic | 0 | **constant** | ∅ |
| mandatory_logic | 0 | **constant** | ∅ |
| obscure_type | 0 | **constant** | ∅ |
| included_tab_id | 0 | **constant** | ∅ |
| sys_reference_id | 0 | **constant** | ∅ |
| default_value | 0 | **constant** | ∅ |
| sort_no | 0 | **constant** | ∅ |
| is_active | 1 | **constant** | true |
| allowed_roles | 21 | varies | {Accountant,Admin,Administrator,Auditor, |

## sys_field_group (491 rows)

| Column | Distinct | Verdict | Sample |
|---|---|---|---|
| sys_tab_id | 88 | varies | 009268c1-7222-419b-ab52-44c064c2a81d |
| name | 6 | varies | Highlights |
| description | 56 | varies | Fields the model did not place in a sect |
| seq_no | 6 | varies | 10 |
| columns | 2 | varies | 1 |
| layout_type | 2 | varies | single |
| field_group_type | 1 | **constant** | C |
| is_collapsed_by_default | 2 | varies | false |
| is_active | 1 | **constant** | true |

## sys_reference (149 rows)

| Column | Distinct | Verdict | Sample |
|---|---|---|---|
| name | 149 | varies | AccessLevel |
| description | 149 | varies | Access level for windows and tables |
| validation_type | 3 | varies | L |
| vformat | 0 | **constant** | ∅ |
| is_active | 1 | **constant** | true |

## sys_ref_list (809 rows)

| Column | Distinct | Verdict | Sample |
|---|---|---|---|
| sys_reference_id | 134 | varies | 100 |
| value | 475 | varies | A |
| name | 475 | varies | A NEGATIVE |
| description | 0 | **constant** | ∅ |
| valid_from | 0 | **constant** | ∅ |
| valid_to | 0 | **constant** | ∅ |
| is_active | 1 | **constant** | true |

## sys_ref_table (0 rows)

| Column | Distinct | Verdict | Sample |
|---|---|---|---|
| sys_reference_id | 0 | **constant** | ∅ |
| sys_table_id | 0 | **constant** | ∅ |
| key_column_id | 0 | **constant** | ∅ |
| display_column_id | 0 | **constant** | ∅ |
| is_value_displayed | 0 | **constant** | ∅ |
| order_by_clause | 0 | **constant** | ∅ |
| where_clause | 0 | **constant** | ∅ |
| is_active | 0 | **constant** | ∅ |

## sys_val_rule (0 rows)

| Column | Distinct | Verdict | Sample |
|---|---|---|---|
| name | 0 | **constant** | ∅ |
| description | 0 | **constant** | ∅ |
| type | 0 | **constant** | ∅ |
| code | 0 | **constant** | ∅ |
| error_msg | 0 | **constant** | ∅ |
| is_active | 0 | **constant** | ∅ |

## sys_role (32 rows)

| Column | Distinct | Verdict | Sample |
|---|---|---|---|
| name | 32 | varies | Accountant |
| description | 32 | varies | Declared by %%rbac as accountant |
| user_level | 2 | varies | C |
| is_master_role | 2 | varies | false |
| is_can_export | 1 | **constant** | true |
| is_can_report | 1 | **constant** | true |
| is_personal_lock | 1 | **constant** | false |
| is_personal_access | 1 | **constant** | false |
| max_query_records | 1 | **constant** | 0 |
| connection_profile | 0 | **constant** | ∅ |
| preference_type | 0 | **constant** | ∅ |
| is_show_accounting | 2 | varies | false |
| is_active | 1 | **constant** | true |
| role_key | 32 | varies | accountant |

## sys_access_control (0 rows)

| Column | Distinct | Verdict | Sample |
|---|---|---|---|
| name | 0 | **constant** | ∅ |
| description | 0 | **constant** | ∅ |
| is_active | 0 | **constant** | ∅ |

## sys_system (17 rows)

| Column | Distinct | Verdict | Sample |
|---|---|---|---|
| config_key | 17 | varies | AI_API_KEY |
| config_value | 13 | varies |  |
| data_type | 4 | varies | boolean |
| category | 7 | varies | ai |
| description | 17 | varies | API key for the LLM endpoint. Masked in  |
| is_sensitive | 2 | varies | false |
| is_active | 1 | **constant** | true |
