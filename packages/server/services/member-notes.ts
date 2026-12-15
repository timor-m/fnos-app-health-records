import {createHash} from 'node:crypto';
import {createError} from 'h3';

export function memberNotesVersion(notes:unknown) {
  return createHash('sha256').update(typeof notes==='string'?notes:'').digest('hex');
}

export function cleanMemberNotes(value:unknown):string|null {
  if(value===undefined||value===null)return null;
  if(typeof value!=='string'||value.length>2000)throw createError({statusCode:400,statusMessage:'成员备注须为文本，最多填写 2000 字'});
  return value.trim()||null;
}
