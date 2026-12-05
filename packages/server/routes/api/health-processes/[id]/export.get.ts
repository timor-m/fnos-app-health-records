import {createError,defineEventHandler,getQuery,getRouterParam,setHeader} from 'h3';
import {buildProcessExport} from '../../../../services/health-process-export.service';
import {getRequestUser} from '../../../../utils/request-user';
import {ok} from '../../../../utils/api-response';
export default defineEventHandler(event=>{
 setHeader(event,'cache-control','no-store');
 const query=getQuery(event);let excluded:string[]=[];
 try{if(query.excluded){const value=JSON.parse(String(query.excluded));if(!Array.isArray(value)||value.some(item=>typeof item!=='string'))throw Error();excluded=value;}}catch{throw createError({statusCode:400,statusMessage:'资料范围无效'});}
 return ok(buildProcessExport(getRequestUser(event),getRouterParam(event,'id')||'',{from:query.from?String(query.from):undefined,to:query.to?String(query.to):undefined,excluded}));
});
