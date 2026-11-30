import intakeDocumentDownloadHandler from '../../api/intake/document-download';
import { adaptFetchHandler } from './_fetch-handler-adapter';

export const handler = adaptFetchHandler(intakeDocumentDownloadHandler);
