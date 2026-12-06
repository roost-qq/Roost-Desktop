/** Archive source record for a Roost integration that was extracted without Git metadata. */
export interface RoostArchiveSourceRecord {
  /** Source transport recorded in the packaging run. */
  readonly kind: 'archive'
  /** Integration-relative path to the verified source archive. */
  readonly archive: string
  /** Single top-level directory stored in the official commit archive. */
  readonly archiveRoot: string
  /** SHA-256 computed from the archive bytes during packaging. */
  readonly sha256: string
  /** ZIP verification does not prove the extracted tree still matches the archive. */
  readonly extractedSourceIntegrity: 'not-verified'
  /** No Git checkout metadata is available in an extracted source archive. */
  readonly git: null
}

/** Packaging identity and source origin for a locally patched Roost integration. */
export interface RoostSourceRecord {
  /** Product version locked for the official source component. */
  readonly version: string
  /** Official source commit that forms the local-patch baseline. */
  readonly commit: string
  /** Local product patches make the source tree intentionally different from the baseline. */
  readonly dirty: true
  /** Archive path and verification state recorded alongside target metadata. */
  readonly source: RoostArchiveSourceRecord
}

/** Roots used to locate and verify one extracted Roost integration. */
export interface RoostSourceRecordOptions {
  /** Integration root containing `product/source-lock.json` and `upstream/`. */
  readonly integrationRoot: string
  /** Extracted deepseek-harness repository root being packaged. */
  readonly repositoryRoot: string
}

/**
 * Read and verify the official deepseek-harness archive described by an integration's source lock.
 * @param options - Integration and extracted repository roots.
 * @returns Locked product version, baseline commit, local-patch state, and archive source record.
 */
export function readRoostSourceRecord(options: RoostSourceRecordOptions): RoostSourceRecord
