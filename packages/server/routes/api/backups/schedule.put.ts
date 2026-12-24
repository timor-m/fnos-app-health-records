import { defineEventHandler, readBody } from 'h3';
import { saveBackupSchedule, requireBackupAdmin } from '../../../services/backup-schedule.service';
import { getRequestUser } from '../../../utils/request-user';
import { ok } from '../../../utils/api-response';
export default defineEventHandler(async event=>{const user=getRequestUser(event);requireBackupAdmin(user);return ok(saveBackupSchedule(user,await readBody(event)));});
