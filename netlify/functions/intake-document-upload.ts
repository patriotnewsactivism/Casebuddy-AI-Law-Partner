import intakeDocumentUploadHandler from '../../api/intake/document-upload';
import { adaptFetchHandler } from './_fetch-handler-adapter';

export const handler = adaptFetchHandler(intakeDocumentUploadHandler);
