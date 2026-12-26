import { defineEventHandler, getQuery, getRouterParam } from 'h3';
import { getHealthDocumentBundle } from '../../../../services/health-document.service';
import { getRequestUser } from '../../../../utils/request-user';
import { ok } from '../../../../utils/api-response';
export default defineEventHandler(event=>ok(getHealthDocumentBundle(getRequestUser(event),getRouterParam(event,'id')||'',getQuery(event).includeDetail==='true')));
