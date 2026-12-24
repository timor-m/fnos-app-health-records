import { createHmac, randomBytes } from 'node:crypto';
import { createError, defineEventHandler } from 'h3';
import { withMultipartUpload } from '../../../utils/read-multipart-upload';
import { getRequestUser } from '../../../utils/request-user';
import { ok } from '../../../utils/api-response';
import { assertMemberManage, requireAuthenticated } from '../../../services/member.service';
import { getDatabase } from '../../../database/client';
import { requestWorker } from '../../../services/ocr-worker-client';
import {
  createUploadFromStagedFilesWithCommit,
  persistValidatedFile,
  validateLocalFiles,
} from '../../../services/upload.service';
import { createMeasurement } from '../../../services/measurement.service';
import { photoKeys, readPhotoLines } from '../../../../shared/measurement-photo';
import { maxUploadFileBytes } from '../../../../shared/upload-limits';

// Bind the preview to this original and member without retaining unconfirmed images.
const secret = randomBytes(32);
export default defineEventHandler(async (event) => {
  const user = getRequestUser(event);
  requireAuthenticated(user);
  return withMultipartUpload(
    event,
    {
      files: 1,
      fileBytes: maxUploadFileBytes,
      requestBytes: maxUploadFileBytes + 1048576,
      sizeMessage: '请每次提交一张不超过 40 MB 的图片',
    },
    async ({ fields, files }) => {
      const { memberId } = fields;
      assertMemberManage(user, memberId);
      const part = files[0];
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
        return ok({ ...preview, token: sign(preview) });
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
      return ok({ reportId: upload.reportId });
    },
  );
});
