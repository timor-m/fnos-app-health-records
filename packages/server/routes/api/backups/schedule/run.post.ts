import { defineEventHandler, setResponseStatus } from 'h3';
import { runBackupScheduleOnce } from '../../../../services/backup-schedule.service';
import { getRequestUser } from '../../../../utils/request-user';
import { ok } from '../../../../utils/api-response';
export default defineEventHandler(event=>{const task=runBackupScheduleOnce(getRequestUser(event));setResponseStatus(event,202);return ok(task);});
