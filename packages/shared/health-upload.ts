import type { HealthRecordRef } from './health-record-associations';
export type HealthUploadContext = {
  ocrOnly?: boolean;
  imageOnly?: boolean;
  processId?:string;relatedRecord?:HealthRecordRef;reminderId?: string;
};
