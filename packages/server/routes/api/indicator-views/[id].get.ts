import {defineEventHandler,getRouterParam,getQuery} from 'h3';
import {readIndicatorView,indicatorViewTrends} from '../../../services/indicator-views.service';
import {getRequestUser} from '../../../utils/request-user';
import {queryTrendSnapshotSeries} from '../../../services/trend-snapshot-query.service';
import {ok} from '../../../utils/api-response';
export default defineEventHandler(event=>{
 const user=getRequestUser(event),id=getRouterParam(event,'id')||'';
 if(getQuery(event).scope==='true'){
  const series=indicatorViewTrends(user,id,getQuery(event).reportType);
  const view=readIndicatorView(user,id);
  const {groups}=queryTrendSnapshotSeries(user,view.memberId,{limit:1});
  return ok({series,groups});
 }
 return ok(getQuery(event).trends==='true'?indicatorViewTrends(user,id,getQuery(event).reportType):readIndicatorView(user,id));
});
