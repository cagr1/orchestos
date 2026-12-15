import {
  renderCuratorRetry,
  renderCuratorSystem,
  renderImportFix,
  renderImportSystem,
} from '../../prompts/gen-text.ts'

const CURATOR_SYSTEM = renderCuratorSystem()
const IMPORT_SYSTEM = renderImportSystem()

const importFixMessage = renderImportFix
const curatorRetryMessage = renderCuratorRetry

export { CURATOR_SYSTEM, curatorRetryMessage, IMPORT_SYSTEM, importFixMessage }
