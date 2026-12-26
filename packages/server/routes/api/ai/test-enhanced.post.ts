import {defineEventHandler,readBody} from 'h3';
import {getRequestUser} from '../../../utils/request-user';
import {ok} from '../../../utils/api-response';
import {testAiEnhanced} from '../../../services/ai-enhanced-test.service';
export default defineEventHandler(async event=>ok(await testAiEnhanced(getRequestUser(event),(await readBody<Record<string,unknown>>(event))||{})));
