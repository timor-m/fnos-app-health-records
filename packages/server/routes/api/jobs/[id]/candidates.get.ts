import {defineEventHandler,getRouterParam} from 'h3';
import {listCandidateReviews} from '../../../../services/candidate-review.service';
import {getRequestUser} from '../../../../utils/request-user';
import {ok} from '../../../../utils/api-response';
export default defineEventHandler(async event=>ok(await listCandidateReviews(getRequestUser(event),getRouterParam(event,'id')||'')));
