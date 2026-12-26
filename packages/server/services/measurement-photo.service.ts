import { createHmac, randomBytes } from 'node:crypto';
import { createError } from 'h3';
import { assertMemberManage } from '../services/member.service';
import { getDatabase } from '../database/client';
import { requestWorker } from '../services/ocr-worker-client';
import {
  createUploadFromStagedFilesWithCommit,
  persistValidatedFile,
  validateLocalFiles,
} from '../services/upload.service';
import { createMeasurement } from '../services/measurement.service';
import { photoKeys, readPhotoLines } from '../../shared/measurement-photo';

import type { RequestUser } from '../domain/request-user';
const secret = randomBytes(32);
export async function processMeasurementPhoto(user:RequestUser,fields:Record<string,string>,part:{filename:string;path:string;size:number}){
      const { memberId } = fields;
      assertMemberManage(user, memberId);
      if (!part) throw createError({ statusCode: 400, statusMessage: '请选择照片' });
      const input = [{ originalName: part.filename || 'photo.jpg', sourcePath: part.path, size: part.size }];
      const [file] = validateLocalFiles(input);
      if (file.detected.kind !== 'image') throw createError({ statusCode: 400, statusMessage: '仅支持图片' });
      const digest = persistValidatedFile(file);
      const exists = () =>
        Boolean(
          getDatabase()
            .prepare(
              `SELECT 1 FROM report_pages p JOIN reports r ON r.id=p.report_id
      WHERE r.member_id=? AND p.sha256=? AND r.status<>'trashed' LIMIT 1`,
            )
            .get(memberId, digest),
        );
      const sign = (preview: unknown) =>
        createHmac('sha256', secret)
          .update(JSON.stringify([user.id, memberId, digest, preview]))
          .digest('hex');
      if (fields.action === 'preview') {
        const uploadedAt = new Date().toISOString();
        const result = await requestWorker({
          action: 'ocr',
          imagePath: part.path,
          mimeType: file.detected.mimeType,
          imageRole: 'measurement',
        });
        const preview = {
          digest,
          uploadedAt,
          ...readPhotoLines(result.lines || [], result.photoRows),
          metadata: result.photoMetadata || {},
          duplicate: exists(),
        };
        return { ...preview, token: sign(preview) };
      }
      if (fields.action !== 'confirm') throw createError({ statusCode: 400, statusMessage: '请先核对图片' });
      let data;
      try {
        data = JSON.parse(fields.confirmation);
      } catch {
        throw createError({ statusCode: 400, statusMessage: '核对信息无效' });
      }
      const { preview, values, recordedAt, processId, relatedRecords = [] } = data || {};
      if (!preview || !values || !Array.isArray(relatedRecords) || data.token !== sign(preview))
        throw createError({ statusCode: 409, statusMessage: '照片与识别结果不匹配或已过期，请重新选择' });
      if (exists()) throw createError({ statusCode: 409, statusMessage: '该图片已保存，请到记录页核对' });
      const samples = photoKeys
        .filter((key) => values[key] != null && values[key] !== '')
        .map((key) => ({ canonicalKey: key, value: values[key] }));
      if (
        samples.some((sample) => !Number.isInteger(sample.value)) ||
        Boolean(values.vital_systolic_bp) !== Boolean(values.vital_diastolic_bp)
      )
        throw createError({ statusCode: 400, statusMessage: '请核对整数读数及血压配对' });
      const upload = createUploadFromStagedFilesWithCommit(
        user,
        memberId,
        input,
        randomBytes(16).toString('hex'),
        (report) => {
          createMeasurement(
            user,
            {
              memberId,
              channel: 'import',
              recordedAt,
              samples,
              processId,
              templateId: values.vital_systolic_bp ? 'blood_pressure' : null,
              relatedRecords: [...relatedRecords, { kind: 'report', id: report.reportId }],
            },
            { ...preview, timeSource: ['device','taken','upload','manual'].includes(data.timeSource) ? data.timeSource : 'manual' },
          );
        },
        { imageOnly: true },
      );
      return { reportId: upload.reportId };
}
