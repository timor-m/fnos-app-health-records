import {defineEventHandler,getRouterParam,readBody} from 'h3';
import {resolveCandidateReview} from '../../../../../services/candidate-review.service';
import {getRequestUser} from '../../../../../utils/request-user';
import {ok} from '../../../../../utils/api-response';
export default defineEventHandler(async event=>ok(resolveCandidateReview(getRequestUser(event),getRouterParam(event,'id')||'',getRouterParam(event,'candidateId')||'',await readBody(event)||{})));
