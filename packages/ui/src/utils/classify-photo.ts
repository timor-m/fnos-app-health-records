import type { PhotoPreview } from '../../../shared/measurement-photo';
import { requestUpload } from './api';

export function classifyPhoto(file: File, memberId: string) {
  const body = new FormData();
  body.set('memberId', memberId);
  body.set('files', file);
  body.set('action', 'preview');
  return requestUpload<PhotoPreview>('measurements/photo', body);
}
