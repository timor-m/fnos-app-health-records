import { createError } from 'h3';
import { isAdministrator, type RequestUser } from '../domain/request-user';
import { readBackupSetting, writeBackupSetting } from '../utils/backup-settings';
function requireBackupAdmin(user:RequestUser) {if(!user.authenticated||!isAdministrator(user))throw createError({statusCode:403,message:'仅管理员可管理完整备份'});}
export function notifyBackup(code:string|null) {
  const previous=readBackupSetting<{code:string|null;at:number;read:string[]}>('notice');
  if(!previous && code===null)return;
  if(previous?.code===code)return;
  writeBackupSetting('notice',{code,at:Date.now(),read:[]});
}
export const backupErrorText:Record<string,string>={BACKUP_SNAPSHOT_TIMEOUT:'备份快照复制超时，备份已停止并解除本次备份暂停，请检查存储后重试',BACKUP_WORKER_TIMEOUT:'备份执行超时，备份已停止，请检查存储后重试',ENOSPC:'备份空间不足，请释放空间或选择其他备份目录',EACCES:'备份目录或原件不可访问，请检查读写权限',EPERM:'备份目录或原件不可访问，请检查读写权限',EROFS:'备份目录只读，请检查挂载状态',EIO:'备份存储读写失败，请检查磁盘',ENOENT:'备份目录或原件不可用，请检查挂载状态',BACKUP_DESTINATION_UNAVAILABLE:'备份目录不可用或已变化，请重新选择并检查挂载及写权限',BACKUP_FAILED:'备份未完成，请检查存储和目录权限后重试',BACKUP_INTERRUPTED:'备份被中断，请重新运行',BACKUP_BUSY_TIMEOUT:'备份等待超过六小时，本次已跳过',BACKUP_STALE:'自动备份已超过预期时间未成功，请检查计划和存储状态',BACKUP_CLEANUP_FAILED:'新备份已完成，旧自动备份清理失败，请检查目录权限'};
export function listBackupNotifications(user:RequestUser): Array<Record<string, import('node:sqlite').SQLOutputValue>> {
  if(!user.authenticated||!isAdministrator(user))return [];
  const notice=readBackupSetting<{code:string|null;at:number;read:string[];archived?:string[]}>('notice');if(!notice || notice.archived?.includes(user.id))return [];
  return [{id:`backup_notice_${notice.at}`,memberId:null,reportId:null,type:'backup',title:notice.code?'自动备份需要处理':'自动备份已恢复正常',message:notice.code?(backupErrorText[notice.code]||backupErrorText.BACKUP_FAILED):'新的完整备份已创建并通过校验。',severity:notice.code?'warning':'info',status:notice.read.includes(user.id)?'read':'unread',createdAt:new Date(notice.at).toISOString(),readAt:null,reportTitle:null}];
}
export function updateBackupNotification(user:RequestUser,id:string,status:string) {requireBackupAdmin(user);const notice=readBackupSetting<{code:string|null;at:number;read:string[];archived?:string[]}>('notice');if(notice&&id===`backup_notice_${notice.at}`){notice.archived=status==='archived'?[...new Set([...(notice.archived||[]),user.id])]:(notice.archived||[]).filter(u=>u!==user.id);notice.read=status==='unread'?notice.read.filter(u=>u!==user.id):[...new Set([...notice.read,user.id])];writeBackupSetting('notice',notice);}return {id,status};}
