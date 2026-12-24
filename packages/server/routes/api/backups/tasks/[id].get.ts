import { defineEventHandler, getRouterParam } from 'h3';
import { getBackupTask } from '../../../../services/backup-schedule.service';
import { getRequestUser } from '../../../../utils/request-user';
import { ok } from '../../../../utils/api-response';
export default defineEventHandler(event=>ok(getBackupTask(getRequestUser(event),getRouterParam(event,'id')||'')));
