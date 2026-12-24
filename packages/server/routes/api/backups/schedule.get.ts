import { defineEventHandler } from 'h3';
import { getBackupSchedule } from '../../../services/backup-schedule.service';
import { getRequestUser } from '../../../utils/request-user';
import { ok } from '../../../utils/api-response';
export default defineEventHandler(event=>ok(getBackupSchedule(getRequestUser(event))));
