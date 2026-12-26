import { createError, defineEventHandler } from 'h3';
import { withMultipartUpload } from '../../../utils/read-multipart-upload';
import { getRequestUser } from '../../../utils/request-user';
import { ok } from '../../../utils/api-response';
import { requireAuthenticated } from '../../../services/member.service';
import { maxUploadFileBytes } from '../../../../shared/upload-limits';
import { processMeasurementPhoto } from '../../../services/measurement-photo.service';
export default defineEventHandler(async event => {
 const user=getRequestUser(event); requireAuthenticated(user);
 return withMultipartUpload(event,{files:1,fileBytes:maxUploadFileBytes,requestBytes:maxUploadFileBytes+1048576,sizeMessage:'请每次提交一张不超过 40 MB 的图片'},async ({fields,files})=>{
 const part=files[0];if(!part)throw createError({statusCode:400,statusMessage:'请选择照片'});
 return ok(await processMeasurementPhoto(user,fields,{filename:part.filename||'photo.jpg',path:part.path,size:part.size}));
 });
});
