# Klar-Dating Library Artifact Adoption Register

**Register ID:** `LIB-2026-12-17`  
**Status:** `INTAKE_INVENTORY_COMPLETE / CONTENT_VALIDATION_BLOCKED`  
**Owner:** Klar project owner (single-operator); independent review required for any security/privacy/legal-sensitive adoption  
**Source:** ChatGPT Library folder `/Klar-Dating/`  
**Inventory timestamp:** 2026-12-17 (Europe/Berlin)  
**GitHub comparison baseline:** `Veselin-Takev/Klar-Dating@5a2734496f843acb7b05b40d1f21c8a101d7b2c8` (`main`, observed 2026-12-17 11:01 UTC; PR #441 dependency remediation)  
**Working branch:** `docs/library-artifact-intake-register-20261217`

## 1. Executive decision

The Library folder contains **137 files**: **91 ZIP archives**, **44 SHA-256 sidecars**, and **2 PNG assets**. The complete folder inventory was enumerated using paginated Library metadata.

**No ZIP archive is approved for code or configuration adoption in this register.** The Library connector rejected raw-byte materialization for the ZIP files and Files read reported that ZIP content was unavailable. Therefore no archive was extracted, no member manifest was inspected, no file-level diff against the GitHub baseline was performed, no ZIP hash was independently calculated, and no archived code was tested. Any statement that the ZIP contents were reviewed, merged, or already present in GitHub would be unsupported.

The register is binding as an intake/triage decision record:
- ZIP archive contents: `PENDING` pending an authorized byte-level intake and comparison.
- 44 sidecars: contents read; their hashes are **declared claims only**, not verified against archive bytes.
- 2 PNGs: visually reviewed; retain as design references only pending rights/provenance review.
- No file is deleted, moved, modified, merged, deployed, or imported by this work.

## 2. Evidence and completeness

| Evidence area | Result | What it proves |
|---|---:|---|
| Folder metadata inventory | 137 / 137 | Names, file categories and available sizes/date metadata were enumerated. |
| ZIP archives | 0 / 91 content-inspected | ZIP bytes were not available through the authorized Files materialization/read path. |
| SHA-256 sidecars | 44 / 44 read | The literal digest claims below were read; they do not prove archive integrity. |
| PNG assets | 2 / 2 visually inspected | Visible subject/use only; no licence, consent or source provenance inferred. |
| GitHub baseline | Exact commit verified | Comparison target is the observed `main` SHA stated above, not an October archive. |

The initial root Library listing exposed all nested paths. The folder-specific path endpoint returned no records, so the inventory was reconstructed by filtering the complete paginated root listing for `/Klar-Dating/`. Pagination completed with no remaining cursor and no warnings.

## 3. Decision taxonomy

| Decision | Meaning | Permitted action |
|---|---|---|
| `ADOPT` | Exact content and provenance verified; delta is needed and compatible | May be proposed in a separate implementation PR after required review/tests. |
| `PARTIAL_ADOPT` | Only named paths/hunks are verified as needed | Only explicitly listed paths/hunks may be proposed. |
| `REFERENCE_ONLY` | Useful context/design/evidence, not a source-of-truth implementation | Retain as reference; do not copy into runtime. |
| `SUPERSEDED` | Demonstrably replaced by a later, verified artifact | Retain for audit; do not reintroduce. |
| `DUPLICATE_CANDIDATE` | Name/size suggest a duplicate, byte identity not proven | Do not deduplicate/delete until cryptographic comparison. |
| `PENDING` | Required evidence unavailable or incomplete | No adoption; identify the missing evidence. |
| `CHECKSUM_CLAIM_ONLY` | A checksum sidecar was read, but the original bytes were unavailable for recomputation | Preserve the declared digest; do not treat it as verified integrity or adoption evidence. |
| `REJECT` | Proven unsafe, incompatible, unlicensed or out of scope | Do not adopt; retain decision evidence. |

A filename, version number, upload timestamp, file size, sidecar checksum, audit claim or previous “NO-GO” label is not sufficient by itself to authorize source adoption.

## 4. Intake decisions by artifact group

### 4.1 Release-hardening ZIP series — 72 files

The following archive family is present. It contains the base archive (v1), numbered versions v2–v11, v13–v16, v18–v28, v30–v73, and v75, plus a second `v30(1)` file. Versions v12, v17, v29 and v74 are absent from this folder inventory.

**Decision:** all files remain `PENDING` for byte-level content review. The higher version labels are chronological metadata only; no archive is declared technically superseded without inspecting its contents and evidence.

| # | Library path | Intake status | Reason |
|---:|---|---|---|
| 001 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 002 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v2.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 003 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v3.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 004 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v4.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 005 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v5.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 006 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v6.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 007 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v7.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 008 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v8.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 009 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v9.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 010 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v10.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 011 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v11.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 012 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v13.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 013 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v14.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 014 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v15.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 015 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v16.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 016 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v18.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 017 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v19.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 018 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v20.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 019 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v21.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 020 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v22.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 021 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v23.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 022 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v24.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 023 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v25.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 024 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v26.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 025 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v27.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 026 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v28.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 027 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v30.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 028 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v30(1).zip` | DUPLICATE_CANDIDATE | ZIP bytes unavailable; no code/file adoption permitted. |
| 029 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v31.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 030 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v32.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 031 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v33.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 032 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v34.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 033 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v35.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 034 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v36.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 035 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v37.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 036 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v38.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 037 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v39.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 038 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v40.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 039 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v41.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 040 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v42.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 041 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v43.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 042 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v44.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 043 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v45.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 044 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v46.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 045 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v47.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 046 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v48.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 047 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v49.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 048 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v50.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 049 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v51.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 050 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v52.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 051 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v53.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 052 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v54.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 053 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v55.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 054 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v56.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 055 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v57.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 056 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v58.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 057 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v59.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 058 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v60.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 059 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v61.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 060 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v62.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 061 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v63.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 062 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v64.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 063 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v65.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 064 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v66.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 065 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v67.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 066 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v68.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 067 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v69.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 068 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v70.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 069 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v71.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 070 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v72.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 071 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v73.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |
| 072 | `/Klar-Dating/Klar_05.10.2026_Release_Hardening_2026-10-06_v75.zip` | PENDING | ZIP bytes unavailable; no code/file adoption permitted. |

### 4.2 Other project ZIP archives — 19 files

| # | Library path | Size (bytes) | Metadata date | Decision | Rationale |
|---:|---|---:|---|---|---|
| 074 | `/Klar-Dating/Klar-Dating-main_Github_12.10.2026.zip` | 2,748,223 | 2026-10-12 | PENDING | Latest named GitHub export in folder; still 66 days older than current repository baseline. Archive bytes unavailable. |
| 075 | `/Klar-Dating/Klar_12.10.2026.zip` | 6,301,433 | 2026-10-12 | PENDING | Same-day full project export candidate; content/relationship to GitHub export unknown. |
| 076 | `/Klar-Dating/Klar-App-main_Github_02.10.2026.zip` | 1,689,101 | 2026-10-12 upload | DUPLICATE_CANDIDATE | Same-name (1) pair has identical size; byte identity unverified. |
| 077 | `/Klar-Dating/Klar-App-main_Github_02.10.2026(1).zip` | 1,689,101 | 2026-10-12 upload | DUPLICATE_CANDIDATE | Same-name pair has identical size; byte identity unverified. |
| 078 | `/Klar-Dating/klar-–-echte-gespräche-statt-swipes.zip` | 4,197,996 | 2026-10-06 | DUPLICATE_CANDIDATE | Same-name (1) pair has identical size; byte identity unverified. |
| 079 | `/Klar-Dating/klar-–-echte-gespräche-statt-swipes(1).zip` | 4,197,996 | 2026-10-12 upload | DUPLICATE_CANDIDATE | Same-name pair has identical size; byte identity unverified. |
| 080 | `/Klar-Dating/Klar_Node_Firebase_Fix_2026-10-05.zip` | 158,361 | 2026-10-12 upload | PENDING | Potentially relevant targeted fix; not inspected or accepted. |
| 081 | `/Klar-Dating/Klar_Master_Enterprise_2026-10-05.zip` | 1,981,406 | 2026-10-06 | DUPLICATE_CANDIDATE | Same-name (1) pair has identical size; byte identity unverified. |
| 082 | `/Klar-Dating/Klar_Master_Enterprise_2026-10-05(1).zip` | 1,981,406 | 2026-10-12 upload | DUPLICATE_CANDIDATE | Same-name pair has identical size; byte identity unverified. |
| 083 | `/Klar-Dating/Klar_26.09.2026.zip` | 4,547,534 | 2026-10-12 upload | PENDING | Older dated snapshot; no technical supersession decision without contents. |
| 084 | `/Klar-Dating/Klar_Enterprise_Konsolidierter_Projektstand_v145_2026-10-06.zip` | 2,143,282 | 2026-10-12 upload | PENDING | Named consolidated v145 snapshot; content not inspected. |
| 085 | `/Klar-Dating/Klar_05.10.2026.zip` | 5,613,221 | 2026-10-06 | DUPLICATE_CANDIDATE | Same-name (1) pair has identical size; byte identity unverified. |
| 086 | `/Klar-Dating/Klar_05.10.2026(1).zip` | 5,613,221 | 2026-10-12 upload | DUPLICATE_CANDIDATE | Same-name pair has identical size; byte identity unverified. |
| 087 | `/Klar-Dating/Klar_Enterprise_Merged_RC_2026-10-03.zip` | 1,913,264 | 2026-10-06 | DUPLICATE_CANDIDATE | Same-name (1) pair has identical size; byte identity unverified. |
| 088 | `/Klar-Dating/Klar_Enterprise_Merged_RC_2026-10-03(1).zip` | 1,913,264 | 2026-10-12 upload | DUPLICATE_CANDIDATE | Same-name pair has identical size; byte identity unverified. |
| 089 | `/Klar-Dating/Klar_Enterprise_Consolidated_Master_2026-10-05.zip` | 2,114,531 | 2026-10-06 | DUPLICATE_CANDIDATE | Same-name (1) pair has identical size; byte identity unverified. |
| 090 | `/Klar-Dating/Klar_Enterprise_Consolidated_Master_2026-10-05(1).zip` | 2,114,531 | 2026-10-12 upload | DUPLICATE_CANDIDATE | Same-name pair has identical size; byte identity unverified. |
| 091 | `/Klar-Dating/Klar_05.10.2026_TypeSafe_GateAttempt.zip` | 1,962,810 | 2026-10-06 | PENDING | Gate-attempt archive; likely failed/experimental candidate but title alone is not proof. |
| 092 | `/Klar-Dating/Klar_05.10.2026_TypeSafe_Remediated.zip` | 1,963,011 | 2026-10-06 | PENDING | Remediation candidate; content and verification evidence unavailable. |

**Duplicate candidates (not confirmed):** six same-name pairs have equal sizes: `Klar-App-main_Github_02.10.2026`, `klar-–-echte-gespräche-statt-swipes`, `Klar_Master_Enterprise_2026-10-05`, `Klar_05.10.2026`, `Klar_Enterprise_Merged_RC_2026-10-03`, and `Klar_Enterprise_Consolidated_Master_2026-10-05`. The release series adds the `v30` / `v30(1)` same-size pair. Equal file size is not a cryptographic duplicate check.

**Priority for a later authorized content-intake:** first inspect `Klar-Dating-main_Github_12.10.2026.zip` and `Klar_12.10.2026.zip` as the newest named full-project exports; then inspect targeted candidates `Klar_Node_Firebase_Fix_2026-10-05.zip` and `Klar_05.10.2026_TypeSafe_Remediated.zip`. This is an inspection order, not an adoption approval.

### 4.3 SHA-256 sidecars — 44 files

All 44 sidecar text files were readable. The digest value is copied exactly as declared in the sidecar. **None is marked VERIFIED** because the corresponding ZIP bytes were unavailable and therefore could not be hashed independently. Eleven sidecars use a literal `/mnt/data/klar_gate/` path rather than just the archive basename; the literal path is recorded in the source-reference column.

| # | Sidecar filename | Declared SHA-256 | Literal source reference | Decision |
|---:|---|---|---|---|
| 01 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v25.zip.sha256` | `52a84f648ab1c53b8cee56c29c140ec08c845956bb4f5e90164be5e2cdde7442` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v25.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 02 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v26.zip.sha256` | `f2a0bceaf3c36b2d61fa999b8232d756c9b84b035494073093a861e5fedb8d2c` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v26.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 03 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v27.zip.sha256` | `73bd7a29a6dd6d39b581894147b9ddf1a5969fecf81d60bb9ff329ba64f7b16f` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v27.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 04 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v28.zip.sha256` | `c325df1a47e2468010acdc3bd070297ecc1fcd3b336d741ed3682aeafaa07c9e` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v28.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 05 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v30.zip.sha256` | `22f1f18ffaec25f0ad57d5ed4c46ec912dc35f09e05db801be906b6aa30ace50` | literal sidecar path `/mnt/data/klar_gate/Klar_05.10.2026_Release_Hardening_2026-10-06_v30.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 06 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v31.zip.sha256` | `e64593ca7008c054320adbcc3661466acc9f7b774f927e31d5be1417087ee0c8` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v31.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 07 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v32.zip.sha256` | `6b34cca0abe65cea28d127cfb2af78537e4aafd62fb7dea1af153499e290bacf` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v32.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 08 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v33.zip.sha256` | `65ec805c15e0eff3bff704ed6ce3939652f677d16849797acf13f6e0cd35092a` | literal sidecar path `/mnt/data/klar_gate/Klar_05.10.2026_Release_Hardening_2026-10-06_v33.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 09 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v34.zip.sha256` | `ffe32c9a133283bfe3ac269d8b837321b0f70bfa79b63e2bc786276d6c6e9a0d` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v34.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 10 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v35.zip.sha256` | `a7c26127e6eb9762f7ec8cef310e3bd76195dfc73544e65aa294d2f9a756980d` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v35.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 11 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v37.zip.sha256` | `2afa2de46495e1e10817a6f674468416533c0ce96316bc29619a34aff9931fca` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v37.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 12 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v39.zip.sha256` | `3ff3a695471c215ead5e621951036d5d4d52fce3f2a683ff8e1dcebe1b00de09` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v39.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 13 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v40.zip.sha256` | `289c10d58252d1157f77e85ba03d16f19f03d3650fadfbb85b54c330beb8cc86` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v40.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 14 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v41.zip.sha256` | `2781ccf0e905569b31d93d03a0aab5b1a96d9dca27769a246b2602f90a62ea10` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v41.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 15 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v42.zip.sha256` | `70858c15b0eff7a28e3b3cd3bc301083962b7690baf8262b2061ca8b36921bdc` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v42.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 16 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v43.zip.sha256` | `63a9945b97b8bcefd6d0ff25d0aa8b15fb8d80ee84a779ad3e56075edf831b38` | literal sidecar path `/mnt/data/klar_gate/Klar_05.10.2026_Release_Hardening_2026-10-06_v43.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 17 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v44.zip.sha256` | `165749bc522332e8d56513bc0a2c39e1c18568ef0646dac422010afd3d2577a2` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v44.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 18 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v45.zip.sha256` | `ba729374d1579cddcd1805ccbd617309ca321c9e6e81a40f0314c9778b56a6aa` | literal sidecar path `/mnt/data/klar_gate/Klar_05.10.2026_Release_Hardening_2026-10-06_v45.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 19 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v46.zip.sha256` | `dbdfdfe539361bbc0c4ccc1cad7e3892d043b50441cf49577c4afcbf393cb2ad` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v46.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 20 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v47.zip.sha256` | `1564a9b7ccf7748f21d49c4ff83d3aad94f2b4e8264b86583ff0c381dd8214f2` | literal sidecar path `/mnt/data/klar_gate/Klar_05.10.2026_Release_Hardening_2026-10-06_v47.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 21 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v48.zip.sha256` | `f8a38d0c234e4adf6f78ac692e8d9eec4b1c4ef7a67499e092fde653b292fdee` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v48.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 22 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v49.zip.sha256` | `a071373b736df36a97219f04d77b492ccab4ffc9cdc000d9e76edf34cd752028` | literal sidecar path `/mnt/data/klar_gate/Klar_05.10.2026_Release_Hardening_2026-10-06_v49.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 23 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v50.zip.sha256` | `2656edf6ab826193710e6658985f875d744a2976e39ab663174dc5ded0634ebb` | literal sidecar path `/mnt/data/klar_gate/Klar_05.10.2026_Release_Hardening_2026-10-06_v50.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 24 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v51.zip.sha256` | `37f954f45ffa68735ddfce7803724bd17d9382dcf2b5ea9c70c210e7146bfca7` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v51.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 25 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v52.zip.sha256` | `da2d451b627b648a98f8f609b14bc461979a3ecd4099ba23a884564c9295ea57` | literal sidecar path `/mnt/data/klar_gate/Klar_05.10.2026_Release_Hardening_2026-10-06_v52.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 26 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v53.zip.sha256` | `f107250f4d0b2491ba73ffc593a2c38a2914aca0e83205a4b9246ef6f8138a67` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v53.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 27 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v54.zip.sha256` | `63d29920eaadd43034fc683edb09b8d9b1f96a4a0fcc1298ae1301ea20e3a75d` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v54.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 28 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v55.zip.sha256` | `38378e48aac6686578cd6086ad8003717d409f87a74740f38dfcb5d944db0877` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v55.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 29 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v56.zip.sha256` | `544932625c2aff690d1d4c8806cb83b10d67678b8fa7e603b5518ef4e2848207` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v56.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 30 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v57.zip.sha256` | `46e9ffce3316c20f165ad5b916295419f9fbdd511b314a46c833f5d6861718d3` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v57.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 31 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v58.zip.sha256` | `8737f5557a5af5394ec1a7b1bd9f8d3883d281c8a6eb252c26b0b53007c150f6` | literal sidecar path `/mnt/data/klar_gate/Klar_05.10.2026_Release_Hardening_2026-10-06_v58.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 32 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v59.zip.sha256` | `627e579d8edc41c54ecc8dce9f6656814f632f3582b088c33697b6031394cdd8` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v59.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 33 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v60.zip.sha256` | `f88ab0506275d67e1f02b9eaae7094e68206b4e138fbf0fd8ad674296f981d08` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v60.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 34 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v61.zip.sha256` | `927627115141453f76a5269095b544a323869ca155b9ded48249569c3fa32a3b` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v61.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 35 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v62.zip.sha256` | `05e8be41ffc4b33ac577872b31cf101507e97b420a58b3d3376f885dabd2cf66` | literal sidecar path `/mnt/data/klar_gate/Klar_05.10.2026_Release_Hardening_2026-10-06_v62.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 36 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v63.zip.sha256` | `e7f8ed2d88196ae764897d249d10e230a34aed11b51f0eb813d89bb0617a7b2f` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v63.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 37 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v67.zip.sha256` | `f01a8858de7bd12f2cc62977449cdf108d9ead61cc4ab0648739ae641389ad5f` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v67.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 38 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v68.zip.sha256` | `93bf0b09c4663f283e338709b9b9f29d219507becf17131060b8c60ba256e330` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v68.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 39 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v69.zip.sha256` | `0c2a516af526b59c59fba603b32991ea29dab90685c84206614ec1554347938a` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v69.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 40 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v70.zip.sha256` | `0c53c38d58c58a7b52c28c8e704ea33fc4c129049e575ee9ae05386cdeb573b0` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v70.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 41 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v71.zip.sha256` | `aae60c544bb5fb2d985558abca5f5f1b9350b629f83e8ed1a2216b5584b59f40` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v71.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 42 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v72.zip.sha256` | `59aed9b1075a7eb35443e6ac88895085b8c8c845dd0b7268aa824ba5059fa2e5` | literal sidecar path `/mnt/data/klar_gate/Klar_05.10.2026_Release_Hardening_2026-10-06_v72.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 43 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v73.zip.sha256` | `85b26526ffd053b0495712316e57165f9cd32964764c3ee4f984268bb47969c1` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v73.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |
| 44 | `Klar_05.10.2026_Release_Hardening_2026-10-06_v75.zip.sha256` | `2fa4fdb28e85e31825cb242e63fca8494d4e042c11873ca0b81b5c46f7439f88` | basename `Klar_05.10.2026_Release_Hardening_2026-10-06_v75.zip` | CHECKSUM_CLAIM_ONLY — actual ZIP digest not verified. |

### 4.4 PNG design assets — 2 files

| # | Filename | Size (bytes) | Metadata date | Decision | Visual review |
|---:|---|---:|---|---|---|
| 1 | `Welcoming smile in a leafy city park.png` | 2,704,857 | 2026-10-12 20:10 UTC | REFERENCE_ONLY | Portrait-style lifestyle image of a smiling woman outdoors in a leafy urban park; visually inspected. Rights/licence, release provenance and product placement are not established. |
| 2 | `Coffee and Conversation in the Garden.png` | 2,554,377 | 2026-10-12 20:10 UTC | REFERENCE_ONLY | Lifestyle image of two people conversing over coffee in a garden; visually inspected. Rights/licence, release provenance and product placement are not established. |

Do not ship these assets in the product or marketing materials until source ownership/licence, model/property release where applicable, consent/provenance and intended product placement are documented. The visible imagery alone does not establish those rights.

## 5. Mandatory adoption gate (fail-closed)

### Secure archive intake, malware/secret scanning and retention

Treat every original archive and every extracted member as untrusted input.
The current 137-item inventory has not passed these controls; all 91 ZIPs
therefore remain `PENDING`. These are mandatory prerequisites for a future,
separately authorized byte-level intake:

1. **Quarantine before inspection:** acquire original bytes through an
   authorized source into a dedicated, access-restricted quarantine area.
   Preserve the original read-only. Do not extract into a repository worktree,
   execute scripts, install packages, run binaries, open active documents or
   invoke project tooling from the archive.
2. **Safe archive inspection:** enumerate entries before extraction. Reject or
   keep quarantined archives with absolute paths, traversal, symlink/hardlink
   escapes, duplicate normalized paths, special device files, unexpected
   executables, excessive nesting, excessive member counts, oversized
   decompressed size or suspicious compression ratios. Enforce limits on
   both compressed and expanded bytes. Extract only in a disposable,
   isolated environment with least privilege and no unnecessary network access.
3. **Malware scanning:** scan the original archive and, where supported, every
   extracted member with an approved, maintained anti-malware engine using
   current signatures. Record engine/version, signature timestamp, scan time,
   scope and result. Quarantine detections and unscannable/unsupported files;
   do not import them. Do not upload potentially confidential or personal
   archives to public scanning services without an explicit data-protection
   assessment and approval.
4. **Secret scanning:** run the repository-approved, checksum-verified
   Gitleaks version against the extracted staging tree, including hidden files
   and relevant history where history is imported. Add a manual review for
   credentials and sensitive configuration that automated patterns may miss.
   Never put detected values in logs, tickets or PR text. On any suspected
   secret exposure, stop intake, treat the credential as compromised, revoke
   and rotate it at the issuing system, assess access/use and downstream
   dependencies, and record redacted evidence. History rewriting or removal
   from retained clones is a separate approved incident-remediation action;
   deleting the visible file alone is insufficient.
5. **Encrypted storage and transport:** encrypt original archives, quarantine
   copies, extracted staging data and any retained review bundle at rest using
   an approved storage encryption control; use authenticated TLS for transfer.
   Keep keys separate from the archive, restrict decryption to named reviewers
   and the intake owner, log access, and prohibit public links or broad sharing.
   Password-protected/encrypted archives that cannot be inspected and scanned
   remain `PENDING`; obtain passwords only through an approved secure channel.
6. **Personal-data minimization:** do not ingest real user data, messages,
   profile images, identity/KYC documents or production logs for ordinary
   code adoption. If an archive may contain personal data, pause and classify
   it before extraction or external review. Record purpose, data categories,
   lawful-basis/DPO assessment, access roles, transfer conditions, retention
   trigger and deletion method before processing. Pseudonymized data remains
   personal data where re-identification is possible.
7. **Retention and deletion:** define an approved retention period and owner
   before retaining any intake copy; do not invent a universal duration or
   retain archives indefinitely. Delete disposable extraction trees, scanner
   working copies and reviewer copies when the review purpose ends, subject
   only to a documented legal hold or approved investigation need. Verify
   deletion from active storage and scheduled backups according to the
   provider's documented lifecycle, and record the deletion date, scope and
   verification evidence. Retain only the minimum non-sensitive audit record
   needed to evidence provenance, verified digest, scan result, decision and
   reviewer approval. Any personal-data retention period and Art. 17 handling
   require the appropriate controller/DPO/legal decision.
8. **Fail-closed disposition:** a malware detection, secret finding,
   unscannable member, missing encryption, unverified provenance, unresolved
   personal-data concern or incomplete deletion evidence blocks adoption.
   Keep the item `PENDING` or `REJECT`; do not waive the gate for schedule
   pressure.

References: [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html),
[OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html),
[GDPR Article 32](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng#d1e3020-1-1)
and [GDPR Article 5](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng#d1e1887-1-1).


A future ZIP or extracted member may move from `PENDING` to `ADOPT` / `PARTIAL_ADOPT` only after all applicable steps below are evidenced:

1. **Authorized byte intake:** obtain the exact original file bytes through a permitted source; preserve original filename, Library file ID, retrieval time and source reference. Never use a reconstructed or re-exported archive as if it were the original.
2. **Integrity:** calculate SHA-256 over the actual downloaded ZIP. Compare it with the sidecar claim. A mismatch, missing file or ambiguous sidecar is `PENDING/REJECT` until reconciled.
3. **Archive safety:** list members without extraction first; reject absolute paths, traversal (`..`), symlink escapes, duplicate normalized paths, unexpected executables, oversized expansion and suspicious nesting. Extract only into an isolated temporary directory with limits.
4. **Provenance:** record who/what produced the archive, originating commit/tree if available, generation time, and whether the content contains secrets, personal data, third-party material or generated files.
5. **Exact comparison:** compare extracted content with `main@5a2734496f843acb7b05b40d1f21c8a101d7b2c8` and the established project source-of-truth. Produce a path-level diff; distinguish already merged, stale, conflicting, novel and untracked files. Do not copy entire historical project trees over the current repository.
6. **Security/privacy/legal review:** inspect authentication, tenant boundaries, Firestore/Storage Rules, retention/Art. 17 flows, secrets, dependency manifests, licences and personal data. Security/privacy-sensitive changes require independent AppSec/DPO/SRE review as applicable.
7. **Verification:** run relevant isolated tests and required repository enterprise CI/security gates against the exact proposed PR head. Do not transfer CI results between SHAs.
8. **Approval and traceability:** record exact paths, source archive, original SHA-256, diff summary, issue/PR, reviewer, test run IDs and decision rationale. Only then change the register decision.

## 6. Repository and release controls

- Target branch is `main`; this register is proposed on a documentation-only feature branch and Draft PR. No direct `main` write or merge is permitted here.
- No runtime, Rules, workflow, dependency, lockfile, cloud, IAM, Firebase, Firestore, Storage, TTL, scheduler, secret, token or deployment change is included.
- Preserve `productionApproved=false`; production remains **NO-GO**. All standing P0 and Go-Live gates remain OPEN unless separately and explicitly changed.
- `docs/HANDOVER_STATUS.md` was reviewed and is updated to point to this intake register. `docs/CI_CD_AND_SECURITY_GATES.md` was reviewed; no CI/CD command, workflow, security control or release-gate behavior changes in this artifact-intake workstream, so it is intentionally unchanged.
- The current exact `main` commit is the comparison anchor, not proof that all old archive contents are redundant. Historical material is retained until content comparison justifies a per-file `SUPERSEDED` decision.

## 7. Final decision summary

| Asset class | Count | Final register decision today |
|---|---:|---|
| Historical release-hardening ZIP series | 72 | `PENDING`; no code adoption |
| Other project ZIPs | 19 | `PENDING` or `DUPLICATE_CANDIDATE`; no code adoption |
| SHA-256 sidecars | 44 | `CHECKSUM_CLAIM_ONLY`; not independently verified |
| PNG design assets | 2 | `REFERENCE_ONLY`; rights/provenance gate open |
| **Total** | **137** | **Inventory complete; technical adoption approvals: 0** |

**Current overall status:** `INTAKE_INVENTORY_COMPLETE / CONTENT_VALIDATION_BLOCKED`. This register is authoritative for what was inventoried and what has (and has not) been approved. It does not assert that the archive contents are known, that all historical patches are already implemented, or that the project is production-ready.
