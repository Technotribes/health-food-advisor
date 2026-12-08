# HFA Database Schema Mapping (ST1-001)

| Field | Value |
| --- | --- |
| Task | ST1-001: Architecture Schema Extraction and Database Mapping (Stage 1 plan, Phase A) |
| Assigned / reviewer | Esha Rajput / Mohan Kumar (approval required before ST1-002 and ST1-004) |
| Document status | **DRAFT FOR MOHAN'S REVIEW. NOT APPROVED.** ST1-001 is not DONE until Mohan approves this mapping (S2, ST1-001 acceptance criteria) |
| Last updated | 2026-12-08 |
| Repository baseline | branch `master`, commit `6bacb8b` |

> **Read this first.**
> - The entity inventory now comes from **S1**, the *Architecture Understanding & Comprehension
>   Review* of **System Architecture & Technical Design Specification v1.2**. S1 is a review of the
>   specification, **not the specification itself**. S1 cites specification sections (for example
>   10.7, 13.3, 14, 17, 21.5 and 21.12) that are not available here, so column types and other details
>   in those sections could not be checked (OQ-03).
> - Development scope comes from **S2**, the *Stage 1 — Database & Core Backend Development Plan*.
> - **"Stage 1" means two different things.** In S1, Stage 1/2/3 are the **product pipeline stages**
>   (health profile, product analysis, assessment). In S2, Stage 1 is the **development stage**
>   (database and core backend). This document writes **"pipeline Stage 1/2/3"** and **"dev Stage 1"**.
> - Nothing below invents tables, columns, data types, indexes, constraints or cascade rules. Where
>   the sources are silent, the cell says **OPEN**.

### Status tags

| Tag | Meaning |
| --- | --- |
| `SPEC` | Stated in S1 (architecture) or S2 (Stage 1 plan); the section is cited |
| `AD` | Confirmed by Mohan as an architecture decision (section 3.3) |
| `DERIVED` | Follows directly from a `SPEC` or `AD` statement; Mohan's confirmation is requested |
| `[Verify]` | The architecture itself marks this as needing verification (usually by a Phase 0 spike) |
| `DEFERRED` | The architecture defers this until after beta; not part of the mandatory beta schema |
| `OPEN` | Not answered by any available source |
| `RECOMMENDATION` | Technical suggestion, not approved |

Source citations use the form `S1 §F p16` (section letter and PDF page of S1) or `S2 §4 ST1-006`.

---

## 1. Document purpose

This document turns the approved HFA database architecture into a table and relationship inventory
before any migrations are written (S2 §4 ST1-001). It covers every entity named in the architecture,
its relationships, keys, constraints, status values, ownership, RLS requirements and scope, and it
lists the schema questions that need answers. It is the input to ST1-002 (connection), ST1-004 (schema
implementation) and ST1-006 (RLS policy design), once Mohan approves it.

## 2. Scope and exclusions

**In scope:** schema inventory, relationships, keys, constraints, status values, ownership,
RLS *requirements*, scope classification, open questions, and the legacy Firebase inventory (Appendix A).

**Excluded:**
- Database connection code, Drizzle setup and migrations (ST1-002 to ST1-004).
- Writing RLS policy definitions (ST1-006 designs them; ST1-007 implements them).
- Better Auth integration (ST1-013).
- Any change to source code, Firebase code, configuration, dependencies or lockfiles (AD-07).

## 3. Architecture source documents

### 3.1 Sources

| # | Document | Status | Used for |
| --- | --- | --- | --- |
| S1 | *Health Food Advisor — Architecture Understanding & Comprehension Review* (review of Spec v1.2, dated 2026-12-06, 24 pages) | **Available** (local PDF; not yet in the repository) | Entities, relationships, constraints, ownership, RLS, retention |
| S2 | *Health Food Advisor (HFA) — Stage 1 Database & Core Backend Development Plan* (19 pages) | **Available** (local PDF; not yet in the repository) | Dev Stage 1 scope, ST1-001 deliverables and acceptance criteria |
| S3 | *System Architecture & Technical Design Specification v1.2* (the specification itself) | **NOT AVAILABLE** | Would hold the cited sections and column-level detail (OQ-03) |
| S4 | ADR texts (ADR-002, -003, -006, -007, -009, -013, -017, -022, -026, etc.) | **NOT AVAILABLE**: known only as cited in S1 | — |
| — | Stage 0 documents, `AGENTS.md` | Not available / not present | — |

The earlier D1–D6 list is superseded:
- D1 (Comprehension Review v1.2) is now S1.
- D2 (Stage 1 plan) is now S2.
- The specification itself (S3) and the separate security and API documents remain unavailable.

### 3.2 Repository evidence

Unchanged from earlier revisions. The repository holds a **legacy Express + Firebase/Firestore
scaffold** with no database tables, no Drizzle and no PostgreSQL code. Appendix A lists the files.

### 3.3 Architecture decisions confirmed by Mohan (AD-01 to AD-07)

**Source:** Mohan Kumar, confirmed 2026-12-08 and relayed by the backend developer.

| ID | Decision |
| --- | --- |
| AD-01 | PostgreSQL on NeonDB |
| AD-02 | Drizzle ORM |
| AD-03 | Firebase services must not be used in the HFA MVP; Firebase/Firestore is legacy |
| AD-04 | Every user-data query is scoped to the authenticated user's ID |
| AD-05 | Users must never access another user's data |
| AD-06 | **Better Auth is the confirmed authentication solution.** Firebase Authentication is legacy and is being replaced by Better Auth |
| AD-07 | No Firebase source code is modified or deleted during ST1-001 |

### 3.4 Reconciliation of AD-01 to AD-07 with Spec v1.2 (via S1, S2)

| AD | Spec v1.2 position | Result |
| --- | --- | --- |
| AD-01 | "NeonDB (managed PostgreSQL, confirmed)" (S1 §C L6 p8, §I p20) | **Consistent** |
| AD-02 | "Drizzle ORM (ADR-003)" (S1 §C L2 p6, §I p20) | **Consistent** |
| AD-03 | The architecture names no Firebase service anywhere (S1 §C, §I) | **Consistent** |
| AD-04 | "Every query on user data scoped by user_id = :authUserId" (S1 §C L2 p6, §F p16, §G p17) | **Consistent and now `SPEC`.** The architecture adds the column name `user_id` |
| AD-05 | RLS and isolation tests: "User A cannot read User B's protected records" (S1 §G p17; S2 ST1-007, ST1-008) | **Consistent, and strengthened** by database-level RLS |
| AD-06 | Authentication is **Better Auth** (S1 §B p2, §G p17, §H p19; S2 ST1-013, ST1-014) | **Consistent.** Better Auth is the confirmed authentication solution; Firebase Authentication is legacy and is being replaced by Better Auth (ST1-013, ST1-014). Only implementation details (table names, ID type, deployment model) are `[Verify]` (section 19, Appendix C) |
| AD-07 | S2 places Fastify, Better Auth and the DB connection in ST1-002, ST1-009, ST1-013 | **Still valid** for ST1-001. Firebase replacement happens in those later tasks |

**Other outdated assumptions corrected in this revision:**
- **RLS:** earlier revisions treated RLS as open (OQ-12). The specification makes it **required for beta** (ADR-022).
- **Service role:** earlier revisions treated it as open (OQ-13). The specification defines **separate `app`, `worker` and `migrations` roles**.
- **Backend framework:** the repository uses **Express**. The architecture specifies **Fastify (ADR-002)**. This is not a Firebase item, but it is legacy too (Appendix A.4).
- **Rules UQ-01 to UQ-06:** UQ-01, UQ-03 and UQ-06 were "derived". They are now `SPEC` (section 15.2).

## 4. Architecture extraction summary

| Area | What the architecture specifies | Source |
| --- | --- | --- |
| Platform | NeonDB PostgreSQL, Drizzle; pgvector only for deferred RAG | S1 §C L6 p8, §I p20 |
| Authentication | Better Auth; session validated on every request; user ID taken from the session and bound to the transaction | S1 §G p17; S2 ST1-014 |
| Isolation | App-layer `WHERE user_id = :authUserId` **mandatory**; RLS **required for beta** on user-owned health tables (ADR-022); `SET LOCAL app.user_id` per transaction; roles `app` (no DDL), `worker`, `migrations` | S1 §C L6 p9, §F p16, §G p17 |
| Immutability | Confirmed reports never UPDATE their payload; edits create a new row; supersession flips status | S1 §F p16 |
| Versioning | AI-derived records store `schema_version`, `prompt_version_id`, `ai_run_id`; deterministic findings store `rule_set_version`, `engine_version`; assessments pin report versions | S1 §F p16 |
| Deletion | Hard delete only via the `account.delete` job (cascade); Better Auth tables cascade on user delete; non-identifying tombstone | S1 §D p11–12, §F p17, §G p18 |
| Retention | Conversations purged after 30 days of inactivity; images purged 7 days after confirmation; reports and assessments kept until account deletion | S1 §G p18 |
| Encryption | Provider at-rest encryption; **no field-level encryption in beta** (ADR-013) | S1 §G p18, §H p20 |
| Data in development | Synthetic data only until ADR-009 closes | S1 §A p2, §G p18; S2 §7.4 |
| Not in S1 | Column data types (except JSONB fields), most nullability, parent FK column names, PK type, most status values | → OPEN |

## 5. Database entity inventory

Every table named in S1 §C L6 (pp 8–9) and §F (pp 15–16) is listed below. **No other table is added.**
Implementation status for all of them: **not implemented**, since the repository has no PostgreSQL schema.

### 5.1 Mandatory beta schema

| # | Table | Domain | Purpose (from S1) | Ownership | Source |
| --- | --- | --- | --- | --- | --- |
| T01 | `user` `[Verify]` | Auth | Better Auth core identity | Self / Better Auth | S1 §C L6 p8, §F p15 |
| T02 | `session` `[Verify]` | Auth | Better Auth sessions | User (Better Auth) | S1 §C L6 p8 |
| T03 | `account` `[Verify]` | Auth | Better Auth accounts | User (Better Auth) | S1 §C L6 p8 |
| T04 | `verification` `[Verify]` | Auth | Better Auth verification | Better Auth (OPEN) | S1 §C L6 p8 |
| T05 | `user_profiles` | Users | App-level consent, locale, region | User-owned | S1 §B p2, §C L6 p8, §F p15 |
| T06 | `consent_events` | Users | Audit trail of consent grants. **S1 says "proposed in 21.5"** | User-owned | S1 §F p15, §G p18 (OQ-21) |
| T07 | `conversations` | Pipeline Stage 1 | Health-profile chat container (`kind=health_profile`) | User-owned | S1 §C L6 p8, §F p15 |
| T08 | `conversation_messages` | Pipeline Stage 1 | Individual turns | User-owned | S1 §C L6 p8, §F p15 |
| T09 | `profile_states` | Pipeline Stage 1 | Authoritative structured intake state (JSONB) | User-owned | S1 §C L6 p8, §F p15 |
| T10 | `health_profile_reports` | Pipeline Stage 1 | Versioned reports, immutable once confirmed | User-owned | S1 §C L6 p8, §F p15 |
| T11 | `hpr_conditions` | Pipeline Stage 1 | Conditions extracted into the report | User-owned (via report) | S1 §F p15 |
| T12 | `hpr_allergies` | Pipeline Stage 1 | Normalised allergy codes for matching | User-owned (via report) | S1 §F p15 |
| T13 | `hpr_restrictions` | Pipeline Stage 1 | Dietary restrictions | User-owned (via report) | S1 §F p15 |
| T14 | `hpr_preferences` | Pipeline Stage 1 | Preferences | User-owned (via report) | S1 §F p15 |
| T15 | `hpr_goals` | Pipeline Stage 1 | Goals | User-owned (via report) | S1 §F p16 |
| T16 | `products` | Pipeline Stage 2 | Product snapshots | **Mixed**: shared snapshots, plus "user-owned product snapshots" (OQ-24) | S1 §C L6 p8, §D p12, §F p16 |
| T17 | `product_ingredients` | Pipeline Stage 2 | Ingredients with allergen codes | Follows `products` (OPEN) | S1 §F p16 |
| T18 | `product_nutrients` | Pipeline Stage 2 | Nutrients | Follows `products` (OPEN) | S1 §F p16 |
| T19 | `scans` | Pipeline Stage 2 | User scan session (barcode or photos) | User-owned | S1 §F p16 |
| T20 | `scan_assets` | Pipeline Stage 2 | Uploaded label images (storage key, purge date) | User-owned (via scan) | S1 §F p16 |
| T21 | `ocr_results` | Pipeline Stage 2 | Extracted label fields, confidence, user corrections | User-owned (via scan) | S1 §F p16 |
| T22 | `product_analysis_reports` | Pipeline Stage 2 | Versioned product reports | **Unclear**: "reusable for any user" vs deleted with the account (OQ-25) | S1 §E p13, §D p11, §F p16 |
| T23 | `assessments` | Pipeline Stage 3 | Personalised assessment; pins report versions | User-owned | S1 §F p16 |
| T24 | `assessment_findings` | Pipeline Stage 3 | Individual findings with origin and severity | User-owned (via assessment) | S1 §F p16 |
| T25 | `rule_sets` | Safety rules | Versioned rule collections | System | S1 §F p16 |
| T26 | `safety_rules` | Safety rules | Rules (type, definition, severity) | System | S1 §F p16 |
| T27 | `allergen_aliases` | Safety rules | Alias → allergen code match table | System | S1 §F p16 |
| T28 | `prompt_versions` | AI | Registered prompt versions | System | S1 §F p16 |
| T29 | `model_configs` | AI | Per-stage model settings | System | S1 §F p16 |
| T30 | `ai_runs` | AI | AI execution audit (no prompt or response text) | System; user link OPEN (OQ-26) | S1 §C L4 p7, §F p16 |
| T31 | `usage_records` | Operations | Per-user, per-day counters | User-owned | S1 §F p16 |
| T32 | `jobs` | Operations | Job queue | System | S1 §C L3 p7, §F p16 (OQ-27) |
| T33 | `job_runs` | Operations | Job audit records | System | S1 §C L3 p7, §F p16 (OQ-27) |
| T34 | `export_requests` | Operations | Account export requests | User-owned | S1 §F p16 |
| T35 | `deletion_requests` | Operations | Account deletion requests | User-owned (retention after deletion OPEN, OQ-28) | S1 §D p11, §F p16 |

### 5.2 Deferred (post-beta), excluded from the mandatory beta schema

| # | Table / feature | Source |
| --- | --- | --- |
| DF1 | `knowledge_sources` | S1 §C L6 p9, §F p16 ("Knowledge (deferred)") |
| DF2 | `knowledge_releases` | Same |
| DF3 | `knowledge_chunks` (with pgvector embeddings) | Same |
| DF4 | `pgvector` extension and index type (HNSW vs IVFFlat `[Verify]`) | S1 §F p17, §H p20 item 9, §I p20 |

Details are in Appendix B.

### 5.3 Mentioned without a table

- **Non-identifying tombstone** after account deletion (S1 §D p12, §G p18): the table or location is OPEN (OQ-28).
- **Evaluation runs:** `prompt_versions.evaluation_run_id` refers to an entity with no table (OQ-29).
- **Payments and subscriptions:** deferred, and no tables are named (S1 §H p20).

## 6. Table and column mapping

Only columns **named in S1** are listed. A data type appears only where S1 states one. Everything
else is OPEN. `id` primary keys are **DERIVED** from the `/{id}` API paths in S1 §B–D; their type is OPEN (OQ-04).

| Table | Column | Type | Constraint / note | Status / source |
| --- | --- | --- | --- | --- |
| all user-owned tables | `user_id` | OPEN (matches Better Auth `user.id` type `[Verify]`) | Present on every user-owned table; filter for every query; RLS key | `SPEC` S1 §F p16 |
| `user_profiles` | `consent_ai_processing_at` | OPEN (timestamp) | AI-processing consent time | `SPEC` S1 §G p18 |
| `user_profiles` | `policy_version` | OPEN | Consent policy version | `SPEC` S1 §G p18 |
| `user_profiles` | `locale`, `region` | OPEN | — | `SPEC` S1 §C L6 p8 |
| `conversations` | `kind` | OPEN | Known value `health_profile` | `SPEC` S1 §F p15 |
| `conversations` | `status` | OPEN | Values OPEN | `SPEC` S1 §C L6 p8 |
| `conversations` | prompt version (name OPEN) | OPEN | — | `SPEC` S1 §C L6 p8 |
| `conversation_messages` | `role`, `content` | OPEN | Role values OPEN | `SPEC` S1 §F p15 |
| `conversation_messages` | `ai_run_id` | OPEN | Refers to `ai_runs` | `SPEC` S1 §F p15 |
| `conversation_messages` | sequence number (name OPEN) | OPEN | State patches cite "valid seq numbers" | `SPEC` S1 §E p13 |
| `profile_states` | structured state (name OPEN) | **JSONB** | Items carry status reported / confirmed / unknown / ambiguous / needs_clarification | `SPEC` S1 §C L6 p8, §E p12–13 |
| `health_profile_reports` | `status` | enum (values §12) | Enforced at DB level | `SPEC` S1 §F p16–17 |
| `health_profile_reports` | version (name OPEN) | OPEN | Assigned by the backend | `SPEC` S1 §E p13 |
| `health_profile_reports` | payload (name OPEN) | **JSONB** | Never updated after confirmation | `SPEC` S1 §F p16–17 |
| `health_profile_reports` | `confirmed_at` | OPEN (timestamp) | NOT NULL when `status='confirmed'` | `SPEC` S1 §F p17 |
| `health_profile_reports`, `product_analysis_reports` (AI-derived records) | `schema_version`, `prompt_version_id`, `ai_run_id` | OPEN | Required for traceability | `SPEC` S1 §F p16 |
| `hpr_allergies` | `normalized_codes` | OPEN | Indexed for matching | `SPEC` S1 §C L5 p8, §F p17 |
| `hpr_conditions`, `hpr_restrictions`, `hpr_preferences`, `hpr_goals` | — | — | No columns named | OPEN |
| `products` | `barcode`, `source`, `snapshot`, `completeness_score` | OPEN | Known `source` value `ocr_user` | `SPEC` S1 §C L6 p8, §F p16 |
| `product_ingredients` | `position`, `normalized_name`, `allergen_codes` | OPEN | `allergen_codes` and `normalized_name` indexed for matching | `SPEC` S1 §F p16–17 |
| `product_nutrients` | `nutrient_code`, `amount`, `basis` | OPEN | — | `SPEC` S1 §F p16 |
| `scans` | barcode / photo (names OPEN), `status` | OPEN | Known `status` value `failed` | `SPEC` S1 §C L6 p8, §I p21 |
| `scan_assets` | `storage_key`, `purge_after` | OPEN | Purge 7 days after confirmation | `SPEC` S1 §F p16, §G p18 |
| `ocr_results` | extracted fields (name OPEN) | **JSONB** | — | `SPEC` S1 §D p10 |
| `ocr_results` | `user_corrected` | **JSONB** | Stores corrections as a diff | `SPEC` S1 §B p4, §D p10 |
| `ocr_results` | `engine`, `min_confidence`, confidence | OPEN | `engine = 'openrouter:<model_slug>'` | `SPEC` S1 §B p3, §D p10 |
| `product_analysis_reports` | version, `status` | OPEN | Status values §12 | `SPEC` S1 §D p11, §F p16 |
| `assessments` | `health_report_id`, `product_report_id` | OPEN | FKs to the two report tables | `SPEC` S1 §F p16 |
| `assessments` | `health_report_version`, `product_report_version` | OPEN | Pinned at creation | `SPEC` S1 §B p4, §F p16 |
| `assessments` | `overall_level`, `status` | enum (§12) | — | `SPEC` S1 §B p4, §D p11 |
| `assessments` | payload (name OPEN) | **JSONB** | Full assessment | `SPEC` S1 §D p11 |
| `assessment_findings` | `origin`, `severity`, `rule_id`, `rule_version`, `evidence`, `ai_verified` | OPEN (`ai_verified` boolean: `DERIVED`) | `ai_verified=false` for AI observations | `SPEC` S1 §B p4, §F p16 |
| `assessment_findings` (deterministic) | `rule_set_version`, `engine_version` | OPEN | — | `SPEC` S1 §F p16 |
| `rule_sets` | `status`, version | enum (§12) | — | `SPEC` S1 §F p16 |
| `safety_rules` | `type`, `definition`, `severity` | `definition` **JSONB** | — | `SPEC` S1 §F p16 |
| `allergen_aliases` | alias, `allergen_code`, `match_type`, `language` | OPEN | — | `SPEC` S1 §C L6 p9, §F p16 |
| `prompt_versions` | `content_hash`, `evaluation_run_id`, approval | OPEN | — | `SPEC` S1 §F p16 |
| `model_configs` | stage, `provider`, `model`, `params`, `privacy_settings`, `fallback` | OPEN | — | `SPEC` S1 §F p16 |
| `ai_runs` | tokens, cost, latency, versions, `status` | OPEN | **No prompt or response text** | `SPEC` S1 §C L6 p9, §F p16 |
| `usage_records` | per-day counters (names OPEN) | OPEN | Conversations, scans, assessments, tokens, cost per day | `SPEC` S1 §B p5, §F p16 |
| `jobs`, `job_runs`, `export_requests`, `deletion_requests`, `consent_events` | — | — | No columns named | OPEN |
| Better Auth tables | all | `[Verify]` | Names and types to be confirmed by spike 2 | `[Verify]` S1 §F p17, §I p21 |

## 7. Primary key mapping

| Item | Specified | Status |
| --- | --- | --- |
| PK column `id` on entities addressed by `/{id}` (conversations, health reports, scans, assessments) | Implied by the API paths | `DERIVED` |
| PK type for app tables | Not stated | OPEN (OQ-04) |
| Better Auth ID type | "UUID vs text IDs" | `[Verify]` S1 §C L7 p9 |
| PKs of child, system and operations tables | Not stated | OPEN |

## 8. Foreign key mapping

| FK column | From → to | Status / source |
| --- | --- | --- |
| `assessments.health_report_id` | `assessments` → `health_profile_reports` | `SPEC` S1 §F p16 |
| `assessments.product_report_id` | `assessments` → `product_analysis_reports` | `SPEC` S1 §F p16 |
| `conversation_messages.ai_run_id` (and `ai_run_id` on AI-derived records) | → `ai_runs` | Column `SPEC`; FK constraint `DERIVED` |
| `*.prompt_version_id` | → `prompt_versions` | Column `SPEC` (S1 §F p16); FK `DERIVED` |
| `assessment_findings.rule_id` | → `safety_rules` | Column `SPEC`; FK `DERIVED` |
| `*.user_id` | → Better Auth `user` | `DERIVED` (Better Auth tables cascade on user delete); type `[Verify]` (OQ-20) |
| Parent keys of `hpr_*`, `product_ingredients`, `product_nutrients`, `scan_assets`, `ocr_results`, `assessment_findings`, `conversation_messages`, `safety_rules`, `job_runs` | Child → parent | Relationship `SPEC` or `DERIVED` (section 9); **column names OPEN** |
| `prompt_versions.evaluation_run_id` | → no defined table | OPEN (OQ-29) |

## 9. Entity relationships

**Cascade:** only these rules are stated:
- `DELETE RESTRICT` on assessments → reports, except during account deletion (S1 §F p17; also listed there as needing clarification).
- The full cascade of user data in the `account.delete` job (S1 §D p11–12).
- Better Auth tables cascade on user delete (S1 §G p18).

No other cascade rule is assumed.

| # | From | To | Type | FK location | Ownership impact | Cascade | Status / source |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R01 | `health_profile_reports` | `hpr_conditions` | 1:M | child | Child of user-owned report | Account delete | `SPEC` S1 §F p15 |
| R02 | `health_profile_reports` | `hpr_allergies` | 1:M | child | Same | Same | `SPEC` S1 §F p15 |
| R03 | `health_profile_reports` | `hpr_restrictions` | 1:M | child | Same | Same | `SPEC` S1 §F p15 |
| R04 | `health_profile_reports` | `hpr_preferences` | 1:M | child | Same | Same | `SPEC` S1 §F p15 |
| R05 | `health_profile_reports` | `hpr_goals` | 1:M | child | Same | Same | `SPEC` S1 §F p16 |
| R06 | `products` | `product_ingredients` | 1:M | child | Follows product ownership | OPEN | `SPEC` S1 §F p16 |
| R07 | `products` | `product_nutrients` | 1:M | child | Same | OPEN | `SPEC` S1 §F p16 |
| R08 | `scans` | `scan_assets` | 1:M | child | User-owned | Account delete; images purged | `SPEC` S1 §F p16 |
| R09 | `scans` | `ocr_results` | 1:M | child | User-owned | Account delete | `SPEC` S1 §F p16 |
| R10 | `assessments` | `health_profile_reports` | M:1 | `assessments.health_report_id` | Both user-owned | **RESTRICT** except account delete | `SPEC` S1 §F p16–17 |
| R11 | `assessments` | `product_analysis_reports` | M:1 | `assessments.product_report_id` | See OQ-25 | **RESTRICT** except account delete | `SPEC` S1 §F p16–17 |
| R12 | `assessments` | `assessment_findings` | 1:M | child | User-owned | Account delete | `SPEC` S1 §F p16 |
| R13 | `rule_sets` | `safety_rules` | 1:M | child | System | OPEN | `SPEC` S1 §F p16 |
| R14 | `conversations` | `conversation_messages` | 1:M | child | User-owned | Account delete; 30-day inactivity purge | `DERIVED` S1 §F p15 ("individual turns") |
| R15 | `jobs` | `job_runs` | 1:M | child | System | OPEN | `DERIVED` S1 §C L3 p7 (OQ-27) |
| R16 | `user` | `user_profiles` | 1:1 | `user_profiles` | Self | Account delete | `DERIVED` S1 §D p12 ("deletes user_profiles record") |
| R17 | `user` | top-level user-owned tables: `consent_events`, `conversations`, `profile_states`, `health_profile_reports`, `scans`, `assessments`, `usage_records`, `export_requests`, `deletion_requests` | 1:M | `user_id` | Owner | Account delete | `DERIVED` S1 §F p16, §D p11 (child tables: OQ-36; `product_analysis_reports`: OQ-25) |
| R18 | `user` | `session`, `account` | 1:M | Better Auth | Better Auth | Cascade on user delete | `[Verify]` S1 §G p18 |
| R19 | `conversation_messages` | `ai_runs` | M:1 | `ai_run_id` | — | OPEN | `DERIVED` S1 §F p15 |
| R20 | `assessment_findings` | `safety_rules` | M:1 | `rule_id` | — | OPEN | `DERIVED` S1 §F p16 |

**Unresolved relationships.** None of these is drawn as confirmed:
- `profile_states` ↔ `conversations` / `user` (OQ-30)
- `health_profile_reports` ↔ `profile_states` (OQ-30)
- `scans` ↔ `products` (OQ-31)
- `product_analysis_reports` ↔ `products` (OQ-31)
- `ocr_results` ↔ the `ocr_user` product snapshot (OQ-31)
- `ai_runs` ↔ `prompt_versions` / `model_configs` / `user` (OQ-26)
- `allergen_aliases.allergen_code`: no allergen table exists

## 10. Mermaid ER diagram

**Legend:**
- A **solid line** (`--`) is a relationship stated in S1 (`SPEC`).
- A **dotted line** (`..`) is a `DERIVED` or `[Verify]` relationship.

Here the line style shows the approval status, not Mermaid's identifying / non-identifying meaning.
Columns are omitted on purpose, because their types are OPEN. Deferred Knowledge tables are left out.

```mermaid
erDiagram
    health_profile_reports ||--o{ hpr_conditions : "has (SPEC)"
    health_profile_reports ||--o{ hpr_allergies : "has (SPEC)"
    health_profile_reports ||--o{ hpr_restrictions : "has (SPEC)"
    health_profile_reports ||--o{ hpr_preferences : "has (SPEC)"
    health_profile_reports ||--o{ hpr_goals : "has (SPEC)"
    products ||--o{ product_ingredients : "has (SPEC)"
    products ||--o{ product_nutrients : "has (SPEC)"
    scans ||--o{ scan_assets : "has (SPEC)"
    scans ||--o{ ocr_results : "has (SPEC)"
    health_profile_reports ||--o{ assessments : "health_report_id (SPEC)"
    product_analysis_reports ||--o{ assessments : "product_report_id (SPEC)"
    assessments ||--o{ assessment_findings : "has (SPEC)"
    rule_sets ||--o{ safety_rules : "has (SPEC)"
    conversations ||..o{ conversation_messages : "turns (DERIVED)"
    jobs ||..o{ job_runs : "audit (DERIVED)"
    ai_runs ||..o{ conversation_messages : "ai_run_id (DERIVED)"
    safety_rules ||..o{ assessment_findings : "rule_id (DERIVED)"
    user ||..o| user_profiles : "profile (DERIVED)"
    user ||..o{ session : "Better Auth (Verify)"
    user ||..o{ account : "Better Auth (Verify)"
    user ||..o{ conversations : "user_id (DERIVED)"
    user ||..o{ profile_states : "user_id (DERIVED)"
    user ||..o{ health_profile_reports : "user_id (DERIVED)"
    user ||..o{ scans : "user_id (DERIVED)"
    user ||..o{ assessments : "user_id (DERIVED)"
    user ||..o{ usage_records : "user_id (DERIVED)"
    user ||..o{ export_requests : "user_id (DERIVED)"
    user ||..o{ deletion_requests : "user_id (DERIVED)"
    user ||..o{ consent_events : "user_id (DERIVED)"
```

`product_analysis_reports`, `products` and `ai_runs` are not linked to `user` because their ownership
is unresolved (OQ-24, OQ-25, OQ-26).

## 11. Constraints and indexes

### 11.1 Specified (`SPEC`)

| ID | Constraint / index | Table | Source |
| --- | --- | --- | --- |
| CS-01 | Partial unique index `UNIQUE (user_id) WHERE status='confirmed'`: one confirmed health profile per user | `health_profile_reports` | S1 §B p3, §F p16 |
| CS-02 | `CHECK`: `confirmed_at` NOT NULL when `status='confirmed'` (given as an example; which tables it applies to is OPEN) | report tables | S1 §F p17 |
| CS-03 | Status enum values enforced at the database level | all status columns | S1 §F p16 |
| CS-04 | No UPDATE of a confirmed payload; enforced by application triggers (application vs DB trigger is listed for clarification) | report tables | S1 §F p17 (OQ-32) |
| CS-05 | `DELETE RESTRICT` assessments → reports, except account deletion | `assessments` | S1 §F p17 |
| CS-06 | Indexes on `(user_id, status)` and `(user_id, created_at DESC)`: **which tables is not stated** | user-owned tables | S1 §F p17 (OQ-33) |
| CS-07 | `allergen_codes` and normalised names indexed for matching | `product_ingredients`, `hpr_allergies` | S1 §F p17 |
| CS-08 | `ai_runs` stores no prompt or response text | `ai_runs` | S1 §C L6 p9, §F p16 |
| CS-09 | `user_id` on every user-owned table | user-owned tables | S1 §F p16 |
| CS-10 | Assessment immutable once completed; re-running creates a new assessment | `assessments` | S1 §B p4, §E p15 |

### 11.2 Derived (`DERIVED`, needs Mohan's confirmation)

| ID | Constraint | From |
| --- | --- | --- |
| CD-01 | `user_id` NOT NULL on user-owned tables (a row without an owner cannot be scoped or covered by RLS) | CS-09, AD-04 |
| CD-02 | FK from `user_id` to the Better Auth `user` table, with a type matching it | Cascade rule S1 §G p18; type `[Verify]` |
| CD-03 | Index on `user_id` for user-owned tables not covered by CS-06 | AD-04 (every query filters on it) |

### 11.3 Recommendations still open

| ID | Recommendation | Status |
| --- | --- | --- |
| REC-04 | Store timestamps as `timestamptz` | RECOMMENDATION (S1 states no timestamp types) |

REC-01 to REC-03 from earlier revisions are replaced by CS-09, CD-01, CD-02, CD-03 and CS-06.

## 12. Status and enum mapping

| Table.column | Values in S1 | Complete? | Source |
| --- | --- | --- | --- |
| `health_profile_reports.status` | `awaiting_review`, `confirmed`; "draft revision" and "supersession" also mentioned | **No**. Whether `draft` / `superseded` are status values is OPEN (OQ-34) | S1 §B p3, §F p16 |
| `product_analysis_reports.status` | `awaiting_review`; confirmed state implied | **No** (OQ-34) | S1 §D p11 |
| `rule_sets.status` | `draft`, `reviewed`, `approved`, `retired` | Yes, as listed | S1 §F p16 |
| `assessments.status` | `completed` | **No** (OQ-34) | S1 §D p11 |
| `assessments.overall_level` | `avoid`, `caution`, `no_conflicts_found_with_available_data`, `insufficient_data` | Yes, as listed | S1 §B p4 |
| `assessment_findings.origin` | `deterministic`, `ai_observation` | Yes, as listed | S1 §B p4 |
| `assessment_findings.severity` | `avoid`, `caution`, `info` | Yes, as listed | S1 §B p4 |
| `conversations.kind` | `health_profile` | **No** | S1 §F p15 |
| `scans.status` | `failed` | **No** | S1 §I p21 |
| `products.source` | `ocr_user`; Open Food Facts value not named | **No** | S1 §B p4 |
| `jobs` state | includes a dead-letter state | **No** (OQ-27) | S1 §C L3 p7 |
| `profile_states` item status (inside JSONB) | `reported`, `confirmed`, `unknown`, `ambiguous`, `needs_clarification` | Yes (JSON, not a column) | S1 §E p13 |
| `conversations.status`, `conversation_messages.role`, `ai_runs.status`, `allergen_aliases.match_type`, `product_nutrients.basis` | Not listed | OPEN | — |

Job types are fixed in S1 §C L3 p7: `ocr.extract`, `health_report.generate`, `product_report.generate`,
`assessment.run`, `account.export`, `account.delete`, `asset.purge`. Whether they are stored as an enum is OPEN.

## 13. Timestamp, lifecycle and retention

| Item | Specified | Source |
| --- | --- | --- |
| `created_at` | Used in the index `(user_id, created_at DESC)`; which tables is OPEN | S1 §F p17 |
| `confirmed_at` | Required when status is `confirmed` | S1 §F p17 |
| `consent_ai_processing_at` | In `user_profiles` | S1 §G p18 |
| `purge_after` | In `scan_assets` | S1 §F p16 |
| `updated_at`, `deleted_at` | Not mentioned | OPEN (OQ-08) |
| Report lifecycle | awaiting_review → confirmed (immutable); edits create a new version row; supersession flips status and keeps data | S1 §B p3, §F p16 |
| Assessment lifecycle | Created with pinned versions → `completed`; immutable | S1 §D p11, §E p15 |
| Soft delete | Supersession only; **hard delete only via `account.delete`** | S1 §F p17 |
| Retention: conversations | Purged after **30 days of inactivity** (may only be shortened) | S1 §G p18 |
| Retention: images | Purged **7 days after confirmation** (may only be shortened) | S1 §G p18 |
| Retention: reports and assessments | Kept until account deletion | S1 §G p18 |
| Account deletion | Cascade delete of all user data, image purge, `user_profiles` deleted, non-identifying tombstone kept, Better Auth tables cascade | S1 §D p11–12 |
| Naming convention | snake_case table and column names, as used throughout S1 | `DERIVED` S1 |

## 14. User ownership matrix

**RLS column:**
- **Required:** the table holds health information (`DERIVED` classification; confirm in ST1-006).
- **OPEN:** the table is user-owned, but whether it is a "user-owned health table" under ADR-022 is not stated (OQ-35).

| Entity | Ownership type | Ownership field | Expected access | RLS requirement | Source / status |
| --- | --- | --- | --- | --- | --- |
| `conversations`, `conversation_messages`, `profile_states` | User-owned | `user_id` (on children: OQ-36) | Owner only | **Required** | `SPEC` S1 §F p16, §G p17; health classification `DERIVED` |
| `health_profile_reports`, `hpr_conditions`, `hpr_allergies`, `hpr_restrictions`, `hpr_preferences`, `hpr_goals` | User-owned | `user_id` (on children: OQ-36) | Owner; confirmed rows read-only | **Required** | Same |
| `assessments`, `assessment_findings` | User-owned | `user_id` (on children: OQ-36) | Owner; immutable once completed | **Required** | Same |
| `scans`, `scan_assets`, `ocr_results` | User-owned | `user_id` (on children: OQ-36) | Owner | OPEN (OQ-35) | `SPEC` ownership; RLS scope OPEN |
| `product_analysis_reports` | Unclear (OQ-25) | OPEN | OPEN | OPEN | Conflict X-11 |
| `products`, `product_ingredients`, `product_nutrients` | Mixed: shared snapshots + user-owned snapshots | OPEN (OQ-24) | Shared read; user-owned rows owner only | OPEN | Conflict X-10 |
| `user_profiles`, `consent_events` | User-owned | `user_id` | Owner | OPEN (OQ-35) | `SPEC` S1 §B p2, §F p15 |
| `usage_records`, `export_requests`, `deletion_requests` | User-owned | `user_id` | Owner; worker processes requests | OPEN (OQ-35) | `SPEC` S1 §F p16 |
| Better Auth `user`, `session`, `account`, `verification` | Better Auth | `[Verify]` | Better Auth only | OPEN (OQ-37) | `[Verify]` |
| `rule_sets`, `safety_rules`, `allergen_aliases`, `prompt_versions`, `model_configs` | System | — | Read by app / worker; writes OPEN | Not user-scoped | `SPEC` S1 §F p16 |
| `ai_runs` | System, user link OPEN (OQ-26) | OPEN | OPEN | OPEN | `SPEC` S1 §F p16 |
| `jobs`, `job_runs` | System | — | Worker | Not user-scoped | `SPEC` S1 §C L3 p7 |

## 15. Data isolation and RLS requirements

### 15.1 Mandatory design (`SPEC`; ADR-022)

| ID | Requirement | Source |
| --- | --- | --- |
| RLS-01 | **Application-layer scoping is mandatory**: every query on user data includes `user_id = :authUserId` | S1 §C L2 p6, §C L6 p9, §F p16, §G p17 |
| RLS-02 | **RLS is required for beta** on user-owned health tables (ADR-022) | S1 §C L6 p9, §F p16, §G p17 |
| RLS-03 | **`SET LOCAL app.user_id`** in every transaction; the user ID comes from the validated Better Auth session and is "bound to transaction" | S1 §C L6 p9, §F p16, §G p17 |
| RLS-04 | **Separate database roles:** `app` (no DDL), `worker`, `migrations` | S1 §C L6 p9, §G p17–18 |
| RLS-05 | Database credentials only in the host secret manager | S1 §G p18 |
| RLS-06 | Isolation tests with synthetic User A / User B: no cross-user read, update, delete or insert; unauthenticated access denied; behaviour with missing ownership information tested | S2 ST1-008 |

### 15.2 User-scoped query rules (earlier UQ list, re-checked)

| ID | Rule | Status now |
| --- | --- | --- |
| UQ-01 | Every read, list, update and delete of user data filters on the authenticated user ID | `SPEC` (RLS-01) |
| UQ-02 | Single-record access also checks the owner | `DERIVED` (covered by RLS-01, RLS-02) |
| UQ-03 | The owner comes from the validated session, never from client input | `SPEC` S2 ST1-006 ("no policy relies on client-supplied ownership information alone"), ST1-014 |
| UQ-04 | Child rows are reached through an owner-scoped parent, or carry their own `user_id` | OPEN (OQ-36) |
| UQ-05 | No API path returns user data across users | `SPEC` (AD-05; S2 ST1-007) |
| UQ-06 | No user data without authentication | `SPEC` S2 ST1-007, ST1-014 |
| UQ-07 | "Not found" vs "forbidden" for another user's record | OPEN (API design; RFC 9457 errors per S2 ST1-012) |
| UQ-08 | Automated cross-user tests | `SPEC` S2 ST1-008 (no longer a recommendation) |

### 15.3 Open isolation details (for ST1-006, not decided here)

- Which user-owned tables count as **health tables** under ADR-022 (OQ-35).
- Whether child tables carry `user_id` themselves, or RLS reaches them through the parent (OQ-36).
- How the **worker** role handles RLS for jobs that act for a user (`SET LOCAL app.user_id` per job?) and for cross-user jobs (`asset.purge`, `account.delete`): whether it bypasses RLS and under what control (OQ-38).
- **Neon pooler behaviour with RLS and `SET LOCAL`:** `[Verify]`, spike 3 (S1 §C L7 p9, §G p18).
- RLS on Better Auth tables (OQ-37).

No RLS policy is defined in this document.

## 16. Stage 1 versus future-stage scope

### 16.1 Beta schema vs deferred

- **Mandatory beta schema:** T01–T35 (section 5.1).
- **Deferred:** DF1–DF4 (section 5.2, Appendix B).

### 16.2 Dev Stage 1 (S2)

| Item | Dev Stage 1? | Source |
| --- | --- | --- |
| Schema migrations for "the complete Stage 1 database schema" | Yes, ST1-004 | S2 §4 |
| RLS design, implementation and tests | Yes, ST1-006 to ST1-008 | S2 §4 |
| Better Auth tables and session validation | Yes, ST1-013, ST1-014 | S2 §4 |
| Job queue foundation | Yes, ST1-017 (no product, OCR, AI or deletion jobs) | S2 §4 |
| Conversations, scanning, OCR, safety engine, assessments, AI features | **No**: feature work belongs to later stages | S2 §1.3 |
| **Which of T05–T35 ST1-004 creates** | **OPEN (OQ-39).** S2 excludes those *features* but asks for "the complete Stage 1 database schema"; S1 lists "database schema and migrations" in the foundation layer that blocks everything | Conflict X-09 |

## 17. Architecture dependency diagram

```mermaid
flowchart TD
    S1["S1 Comprehension Review<br/>of Spec v1.2 (AVAILABLE)"]
    S2["S2 Stage 1 Development Plan<br/>(AVAILABLE)"]
    S3["S3 Spec v1.2 full text<br/>(NOT AVAILABLE)"]
    AD["AD-01 to AD-07<br/>(Mohan, consistent with S1)"]
    BA{"Better Auth table names,<br/>ID type, deployment [Verify]<br/>spike 2"}
    NEON{"Neon pooler with RLS<br/>and SET LOCAL [Verify]<br/>spike 3"}
    SCOPE{"OQ-39 Which tables<br/>ST1-004 creates"}
    INV["Entity inventory T01-T35<br/>(this document)"]
    OWN["Ownership matrix and<br/>RLS requirements"]
    OPENQ["Open questions<br/>OQ-04, OQ-20 to OQ-39"]
    APP["Mohan approval of ST1-001"]
    ST2["ST1-002 Connection"]
    ST4["ST1-004 Schema migrations"]
    ST6["ST1-006 RLS policy design"]
    ST13["ST1-013 Better Auth"]

    S1 --> INV
    S2 --> INV
    AD --> OWN
    S1 --> OWN
    S3 --> OPENQ
    INV --> OWN
    INV --> OPENQ
    BA --> ST4
    BA --> ST13
    NEON --> ST6
    SCOPE --> ST4
    OWN --> APP
    OPENQ --> APP
    APP --> ST2
    APP --> ST4
    ST4 --> ST6
```

## 18. Contradictions and open questions

### 18.1 Contradictions, inconsistencies and outdated assumptions

| ID | Issue | Evidence | Status |
| --- | --- | --- | --- |
| X-01 | README and `backend/package.json` describe an Express + Firebase stack; the architecture is Fastify + NeonDB + Drizzle + Better Auth | README; S1 §C L2; ADR-002, -003 | OPEN: update in a later task |
| X-02 | The legacy code authenticates with Firebase Authentication; the confirmed solution is Better Auth | `middlewares/auth.ts`, `config/firebase.ts` vs AD-06 (S1 §G; S2 ST1-013) | **RESOLVED**: Better Auth confirmed (AD-06); Firebase Authentication replaced in ST1-013, ST1-014 |
| X-03 | `BaseModel` suggests the Firebase uid as a record id | `models/BaseModel.ts` line 82 | **RESOLVED**: legacy; IDs come from Better Auth / OQ-04 |
| X-04 | Is the "Backend Development Plan" the same as the Stage 1 plan? | — | **RESOLVED**: S2 is the Stage 1 plan |
| X-05 | RLS and service role undefined | — | **RESOLVED**: RLS-02, RLS-04 |
| X-06 | "Stage 1" means pipeline stage in S1 and development stage in S2 | S1 §A; S2 §1 | Handled by terminology in this document |
| X-07 | S1 is a review of Spec v1.2, not the spec; the cited sections (10.7, 13.3, 14, 17, 21.5, 21.12) are unavailable | S1 header | OPEN (OQ-03) |
| X-08 | Layer 6 is titled "NeonDB PostgreSQL + pgvector", but pgvector and RAG are deferred | S1 §C L6 p8 vs §H p20 | Treated as deferred (Appendix B) |
| X-09 | S2 ST1-004 asks for "the complete Stage 1 database schema", while S2 §1.3 excludes pipeline features | S2 §1.3, §4 | OPEN (OQ-39) |
| X-10 | `products` are described as shared snapshots, yet account deletion removes "user-owned product snapshots" | S1 §E p13, §D p12 | OPEN (OQ-24) |
| X-11 | Product analysis reports are "reusable for any user", yet account deletion removes "all product_analysis_reports" | S1 §E p13, §D p11 | OPEN (OQ-25) |
| X-12 | `jobs` / `job_runs` are listed as tables, while the queue is "likely pg-boss [Verify]", which manages its own tables | S1 §F p16, §I p21 | OPEN (OQ-27) |
| X-13 | `consent_events` is listed as an entity but marked "proposed in 21.5" | S1 §F p15, §G p18 | OPEN (OQ-21) |
| X-14 | The "Data structures that need clarification" list (S1 §F p17) includes cascade rules and trigger implementation, which are also stated as decided elsewhere | S1 §F p16–17 | OPEN (OQ-32) |

### 18.2 Open questions

All are for **Mohan Kumar**. Questions resolved in this revision are listed at the end.

| ID | Item | Question | Why it matters | Status |
| --- | --- | --- | --- | --- |
| OQ-03 | Sources | Provide Spec v1.2 itself, or confirm that S1 is the approved basis for the schema. Add S1/S2 to `docs/` (sanitised) | Column types and cited sections are missing | OPEN |
| OQ-04 | Primary keys | PK type for app tables (UUID, identity, text)? Must `user_id` match the Better Auth ID type? | Every FK depends on it | OPEN; Better Auth part `[Verify]` |
| OQ-08 | Timestamps | Do all tables get `created_at`? Is `updated_at` used? | Column definitions | OPEN |
| OQ-20 | Better Auth | Exact table names, ID type (UUID vs text), deployment model (self-hosted in Neon vs SaaS). If SaaS, `user_id` cannot have an FK to `user` | FKs, cascade, RLS | `[Verify]` spike 2 |
| OQ-21 | `consent_events` | Is it approved for beta, or only proposed? | Inventory completeness | OPEN |
| OQ-24 | `products` ownership | How are shared and user-owned snapshots told apart (nullable `user_id`? `source`?) and isolated? | RLS on a mixed table | OPEN |
| OQ-25 | `product_analysis_reports` ownership | Shared and reusable, or user-owned? | RLS, deletion, FK R11 | OPEN |
| OQ-26 | `ai_runs` | Does it link to a user, `prompt_versions` or `model_configs`? Is it deleted with the account? | Usage/cost tracking and deletion | OPEN |
| OQ-27 | Job queue tables | Are `jobs` / `job_runs` app tables, or pg-boss tables? What are the job states? | ST1-017 schema | OPEN / `[Verify]` |
| OQ-28 | Tombstone and `deletion_requests` | Where is the non-identifying tombstone stored? Does `deletion_requests` survive the deletion? | Deletion design | OPEN |
| OQ-29 | `evaluation_run_id` | Which entity does it reference? | Dangling reference | OPEN |
| OQ-30 | Pipeline Stage 1 links | How do `profile_states`, `conversations` and `health_profile_reports` relate (FKs, cardinality)? | Missing relationships | OPEN |
| OQ-31 | Pipeline Stage 2 links | How do `scans`, `products`, `ocr_results` and `product_analysis_reports` relate? | Missing relationships | OPEN |
| OQ-32 | Immutability and cascade | Application or DB trigger for payload immutability? Is `DELETE RESTRICT` final? | CS-04, CS-05 | OPEN (S1 lists it for clarification) |
| OQ-33 | Composite indexes | Which tables get `(user_id, status)` and `(user_id, created_at DESC)`? | CS-06 | OPEN |
| OQ-34 | Status enums | Full value lists for report, assessment, conversation, scan and job statuses | CS-03 enforcement | OPEN |
| OQ-35 | RLS scope | Which user-owned tables are "health tables" under ADR-022? Does RLS also cover scans, OCR results, profiles, usage and requests? | RLS-02 coverage | OPEN |
| OQ-36 | Child-table ownership | Do `hpr_*`, `conversation_messages`, `scan_assets`, `ocr_results`, `assessment_findings` carry `user_id`, or inherit through the parent? | RLS policy form; CS-09 | OPEN |
| OQ-37 | Better Auth and RLS | Are Better Auth tables under RLS, and which role accesses them? | Role design | OPEN |
| OQ-38 | Worker role and RLS | How does `worker` set `app.user_id`? Does it bypass RLS for `asset.purge` / `account.delete`? | Isolation for jobs | OPEN (ST1-006) |
| OQ-39 | ST1-004 scope | Which of T05–T35 does dev Stage 1 migrate: all beta tables, or only auth / users / jobs? | ST1-004 deliverable | OPEN |
| OQ-16 | Existing Firestore data | Does any Firebase project hold real data? | Migration | OPEN |
| OQ-15 | Legacy code timing | Firebase and Express replaced in ST1-002, ST1-009, ST1-012, ST1-013, ST1-014 (Appendix A)? | Avoid two stacks | **PARTLY RESOLVED**: S2 tasks identified; confirm |

**Resolved by S1 / S2:**
- OQ-01: platform.
- OQ-02: Better Auth.
- OQ-05: `hpr_*` are 1:M children of the report.
- OQ-06: products are shared snapshots, with the mixed-ownership part now OQ-24.
- OQ-07: assessments are stored and immutable.
- OQ-09: deletion and retention.
- OQ-10: now OQ-34.
- OQ-11: now OQ-35 / OQ-36.
- OQ-12: RLS required.
- OQ-13: roles, with worker details now OQ-38.
- OQ-14: ADR-013 and the logging rules.

## 19. Blockers and risks

| ID | Type | Description | Owner | Can other work continue? |
| --- | --- | --- | --- | --- |
| B1 | ~~Missing documents~~ | **Partly resolved**: S1 and S2 available; Spec v1.2 itself still missing (OQ-03) | Mohan | Yes; the mapping is based on S1 |
| B2 | ~~Platform conflict~~ | **Resolved** | — | — |
| B3 | ~~Authentication solution~~ | **Resolved**: Better Auth is the confirmed authentication solution (AD-06). Remaining `[Verify]` implementation details in B5 | — | — |
| B4 | ~~Isolation enforcement undefined~~ | **Resolved**: RLS-01 to RLS-04. Details in OQ-35 to OQ-38 | — | — |
| B5 | `[Verify]` | Better Auth table names, ID type and deployment model decide every `user_id` FK and its type | Spike 2 / Mohan | ST1-001 review yes; ST1-004 no |
| B6 | `[Verify]` | Neon pooler behaviour with RLS and `SET LOCAL` | Spike 3 / Mohan | ST1-004 yes; ST1-006/007 no |
| B7 | Scope | Which tables ST1-004 creates (OQ-39) | Mohan | ST1-002/003 yes |
| R-1 | Risk | S1 is a review, not the spec. If the review differs from Spec v1.2, this mapping inherits the difference | Mohan to confirm S1 matches the spec | — |
| R-2 | Risk | Firestore and PostgreSQL both present during the transition | OQ-15, OQ-16 | — |
| R-3 | Risk | AD-01 to AD-07 exist only as relayed confirmations; they are now consistent with S1 | Mohan | — |
| R-4 | Risk | Mixed-ownership tables (`products`, `product_analysis_reports`) are the most likely place for an RLS gap | OQ-24, OQ-25 | — |

## 20. Implementation readiness assessment

| Area | Ready? |
| --- | --- |
| Platform, ORM, authentication provider | **Yes** (AD-01, AD-02; Better Auth) |
| Entity inventory | **Yes, for review**: 35 beta tables, 3 deferred tables + pgvector |
| Relationships | **Partly**: 13 `SPEC`, 7 `DERIVED`; 7 unresolved (OQ-26, OQ-30, OQ-31) |
| Keys | **No**: PK type OPEN; FK types depend on Better Auth `[Verify]` |
| Column types / nullability | **No**: only JSONB columns and a few constraints are specified |
| Status enums | **Partly**: 5 complete lists, others OPEN (OQ-34) |
| Ownership and RLS requirements | **Mostly**: mandatory design specified; scope details OPEN (OQ-35 to OQ-38) |
| Dev Stage 1 table scope | **No** (OQ-39) |

**Overall:**
- The document is **ready for Mohan's review** as the ST1-001 deliverable: an inventory, relationships, a dependency diagram and a list of schema questions (S2 ST1-001 deliverables).
- It is **not approved**. ST1-001 is **not DONE** until Mohan approves it.
- It is **not yet implementation-ready** for ST1-004 until B5, B7 and the key / column OPEN items are answered.

## 21. Mohan approval checklist

- [ ] Confirm S1 (Comprehension Review) as the approved schema basis, or provide Spec v1.2 itself (OQ-03, R-1)
- [ ] Confirm the reconciliation of AD-01 to AD-07 (section 3.4), including AD-06 → Better Auth
- [ ] Confirm the entity inventory T01–T35 and the deferral of DF1–DF4
- [ ] Confirm relationships R01–R20 and answer OQ-26, OQ-30, OQ-31
- [ ] Decide PK type and timestamps (OQ-04, OQ-08); schedule spike 2 for Better Auth (OQ-20)
- [ ] Confirm derived constraints CD-01 to CD-03; answer OQ-32, OQ-33, OQ-34
- [ ] Decide mixed ownership: `products` (OQ-24), `product_analysis_reports` (OQ-25)
- [ ] Decide RLS scope and form: OQ-35, OQ-36, OQ-37, OQ-38 (feeds ST1-006)
- [ ] Decide `consent_events` (OQ-21), the job queue tables (OQ-27), the tombstone (OQ-28) and `evaluation_run_id` (OQ-29)
- [ ] Decide which tables ST1-004 creates (OQ-39)
- [ ] Confirm the legacy replacement mapping (Appendix A) and existing Firestore data (OQ-15, OQ-16)
- [ ] Approve this mapping. Only then can ST1-001 be marked DONE.

---

## Appendix A. Legacy implementation (Firebase / Firestore and Express)

Inventory only. **Nothing was changed (AD-07).** All items are legacy under AD-03 / AD-06 and the
architecture (S1 §C L2: Fastify, Drizzle, Better Auth). The "Replaced in" column refers to S2 tasks.

### A.0 Firebase services in use

| Service | Module | Used in | Classification |
| --- | --- | --- | --- |
| Firebase Admin app | `firebase-admin/app` | `config/firebase.ts` | Legacy (AD-03) |
| Firebase Authentication | `firebase-admin/auth` | `config/firebase.ts`, `types/express.d.ts`, `middlewares/auth.ts` | Legacy (AD-06) → Better Auth |
| Cloud Firestore | `firebase-admin/firestore` | `config/firebase.ts`, `models/BaseModel.ts` | Legacy (AD-03) → NeonDB + Drizzle |

No other Firebase service, rules file or Firebase config file exists.

**Firebase-related files: 16 distinct paths** (verified against the repository on 2026-12-08;
`node_modules`, `backend/dist/` and `docs/` excluded). All 16 are tracked by git, and no path is listed twice.

- **14 files reference Firebase / Firestore directly.** Their text contains "firebase" or "firestore": 8 in A.1 and all 6 in A.2 (including `pnpm-lock.yaml`).
- **2 files re-export a Firebase-dependent module without naming Firebase:** `backend/src/models/index.ts` (re-exports the Firestore `BaseModel`) and `backend/src/middlewares/index.ts` (re-exports the Firebase `requireAuth`).

Files that only *use* these modules are not counted, for example `backend/src/bootstrap/app.ts`.
The earlier figure of 13 left out `pnpm-lock.yaml`, `models/index.ts` and `middlewares/index.ts`.

Breakdown: A.1 lists 10 paths and A.2 lists 6.

### A.1 Source and test files

| File | Usage | Replaced in (S2) |
| --- | --- | --- |
| `backend/src/config/firebase.ts` | Firebase app, `auth`, Firestore `db` | `db` → ST1-002 (connection); `auth` → ST1-013 |
| `backend/src/index.ts` (line 1) | Imports Firebase at startup | ST1-009 (Fastify bootstrap) |
| `backend/src/models/BaseModel.ts` | Firestore collection wrapper; no collections defined | ST1-004 (Drizzle schema) |
| `backend/src/models/index.ts` | Re-exports `BaseModel` (no direct Firebase reference) | ST1-004 (Drizzle schema) |
| `backend/src/middlewares/auth.ts` | Firebase ID-token check | ST1-013, ST1-014 (Better Auth session validation) |
| `backend/src/middlewares/index.ts` (line 4) | Re-exports `requireAuth` (no direct Firebase reference) | ST1-014 |
| `backend/src/types/express.d.ts` | `req.user` typed as Firebase `DecodedIdToken` | ST1-014 |
| `backend/src/middlewares/errorHandler.ts` (lines 24–28) | Firestore error code 6 → HTTP 409 | ST1-012 (RFC 9457 error handling) |
| `backend/src/config/env.ts` (line 18) | `FIREBASE_PROJECT_ID` | ST1-002, ST1-011 |
| `backend/tests/setup.ts` | Mocks the Firebase config | With ST1-002 / ST1-013 |

### A.2 Configuration, dependency and documentation files

| File | Usage | Action |
| --- | --- | --- |
| `backend/package.json` | `firebase-admin`; description "Express + Firebase" | Remove when replaced; Drizzle / Better Auth / Fastify added in their tasks |
| `pnpm-lock.yaml` | Firebase dependency tree | Follows `package.json` |
| `pnpm-workspace.yaml` (`allowBuilds`) | `@firebase/util` build | Remove with `firebase-admin` |
| `backend/.env.example` | Firebase credential path, project id, emulator hosts (placeholders only) | ST1-002, ST1-011 |
| `.gitignore` (lines 16–17) | Ignores Firebase key files | **Keep** while any key may exist locally |
| `README.md` | Describes the Firebase stack | Update after migration (X-01) |
| `backend/dist/` | Compiled legacy code | Not tracked; no action |

### A.3 Data

No Firestore collection is defined in code. Whether a Firebase project holds real data is OPEN (OQ-16).

### A.4 Non-Firebase legacy (noted for completeness)

The backend is built on **Express** (`backend/package.json`, `bootstrap/app.ts`, `middlewares/`). The
architecture specifies **Fastify (ADR-002)**, replaced in ST1-009. This is not a database item.

## Appendix B. Deferred: Knowledge / RAG and pgvector

Excluded from the mandatory beta schema. Documented only so they are accounted for.

| Item | What S1 says | Source |
| --- | --- | --- |
| `knowledge_sources` | Publisher, licence info | S1 §F p16 |
| `knowledge_releases` | Approval status | S1 §F p16 |
| `knowledge_chunks` | Text + vector embeddings (pgvector) | S1 §F p16 |
| `knowledge` module | "RAG sources, retrieval (deferred post-beta)" | S1 §C L2 p6 |
| RAG | Conditionally deferred if validated sources suffice (ADR-026) | S1 §H p20 |
| pgvector | "Vector store (pgvector) — RAG itself deferred to post-beta"; index type HNSW vs IVFFlat `[Verify]` | S1 §H p20, §F p17 |

No columns, keys or relationships are mapped for these tables.

## Appendix C. [Verify] register (database-related)

| ID | Item | Verified by | Source |
| --- | --- | --- | --- |
| V-01 | Better Auth exact table names and column types | Spike 2 | S1 §F p17, §I p21 |
| V-02 | Better Auth ID type: UUID vs text | Spike 2 | S1 §C L7 p9, §I p20 |
| V-03 | Better Auth deployment model: SaaS vs self-hosted | — | S1 §I p21 |
| V-04 | Better Auth Fastify integration | Spike 2 | S1 §C L7 p9 |
| V-05 | Neon pooler behaviour with RLS (`SET LOCAL`) | Spike 3 | S1 §C L7 p9, §G p18 |
| V-06 | Neon cold-start latency, branch features (per-PR preview DBs) | Spike 3 | S1 §C L7 p9, §F p17 |
| V-07 | Job queue (likely pg-boss) with the Neon pooler; pooled vs direct connections | Spike 3 | S1 §F p17, §I p21 |
| V-08 | Partial unique index modelling in Drizzle | Spike | S1 §F p17 |
| V-09 | pgvector index type (deferred) | — | S1 §F p17 |

---

### Validation notes

- Every table in sections 5.1 and 5.2 appears in S1 §C L6 or §F. No table was added.
- Data types appear only where S1 states them (JSONB). All other types are OPEN.
- Cascade behaviour is limited to the three rules S1 states.
- The ER diagram contains only relationships R01–R20, and line style marks `SPEC` vs `DERIVED`.
- No secrets, credentials or real user data are included. The source PDFs were read locally and were not copied into the repository.
- Mermaid diagrams were **checked by script and by reading only**. No Mermaid renderer is installed, and none was installed.
