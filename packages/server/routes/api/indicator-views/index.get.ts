import {defineEventHandler,getQuery} from 'h3';
import {listIndicatorViews} from '../../../services/indicator-views.service';
import {getRequestUser} from '../../../utils/request-user';
import {ok} from '../../../utils/api-response';
export default defineEventHandler(event=>ok(listIndicatorViews(getRequestUser(event),String(getQuery(event).memberId||''))));
