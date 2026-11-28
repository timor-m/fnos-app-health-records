import { defineEventHandler, readBody } from 'h3';
import { queueAiBatchMaintenance } from '../../../services/ai-batch-maintenance.service';
import { getRequestUser } from '../../../utils/request-user';
import { ok } from '../../../utils/api-response';

export default defineEventHandler(async event => ok(queueAiBatchMaintenance(getRequestUser(event), await readBody(event) || {})));
