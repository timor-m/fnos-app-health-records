// Entirely synthetic contents and geometry. No report, patient or institution data.
export const qualitativeLabRows = [
  {name:'酸碱度(PH)',result:'6.4',unit:'',reference:'4.8-8.2'},
  {name:'颜色(COL)',result:'棕色',unit:'',reference:'淡黄色'},
  {name:'透明度(CLA)',result:'浑浊',unit:'',reference:'透明'},
  {name:'尿比重(SG)',result:'1.018',unit:'',reference:'1.002-1.028'},
  {name:'亚硝酸盐(NIT)',result:'阳性(+)',unit:'',reference:'阴性(-)'},
  {name:'尿蛋白(PRO)',result:'弱阳性(±)',unit:'',reference:'阴性(-)'},
  {name:'尿胆红素(BIL)',result:'阴性(-)',unit:'',reference:'阴性(-)'},
  {name:'尿酮体(KET)',result:'1+',unit:'',reference:'阴性(-)'},
  {name:'尿胆原(UBG)',result:'正常',unit:'',reference:'正常'},
  {name:'尿葡萄糖(UGLU)',result:'阴性（－）',unit:'',reference:'阴性(-)'},
  {name:'维生素C(VC)',result:'阴性(-)',unit:'',reference:'阴性(-)'},
  {name:'尿白细胞(LEU)',result:'2+',unit:'',reference:'阴性(-)'},
  {name:'潜血(BLD)',result:'3+',unit:'',reference:'阴性(-)'},
  {name:'尿沉渣镜检白细胞(WBC/HPF)',result:'阴性(-)',unit:'个/HPF',reference:'0-6'},
  {name:'尿沉渣镜检红细胞(RBC/HPF)',result:'未检出',unit:'个/HPF',reference:'0-4'},
  {name:'尿沉渣镜检管形(CAST/LPF)',result:'未见',unit:'个/LPF',reference:'0'},
];
export type SyntheticLabCell = {id:string;text:string;box:number[];confidence:number;tableUnsafe:boolean;tableDiagnostics?:{status:string;mapped:number;unsafe:number}};
export function qualitativeLabCells():SyntheticLabCell[] {
  const cells:SyntheticLabCell[]=[];
  const add=(id:string,text:string,left:number,top:number,width:number,confidence=.99)=>cells.push({id,text,box:[left,top,left+width,top+24],confidence,tableUnsafe:true});
  add('meta','标本：合成标本',100,0,220);
  const columns=[150,620,830,960,1200];
  ['项目名称（英文缩写）','结果','提示','单位','参考区间'].forEach((text,index)=>add('header-'+index,text,columns[index],45+.045*(columns[index]-150),index===0?300:90));
  qualitativeLabRows.forEach((row,index)=>{
    const y=130+index*42;
    const slope=.035-index*.002;
    add('serial-'+index,String(index+1),100,y+3,25);
    add('name-'+index,row.name,150,y,360);
    add('result-'+index,row.result,620,y+slope*(620-150),110);
    if(row.unit)add('unit-'+index,row.unit,960,y+slope*(960-150),95);
    const referenceLeft=index===15?1140:1200;
    add('reference-'+index,row.reference,referenceLeft,y+slope*(referenceLeft-150),index===15?20:120);
  });
  const bottom=130+qualitativeLabRows.length*42;
  add('end','建议与解释：',150,bottom,180);
  add('footer','申请者：合成人员',850,bottom+42,220);
  add('footer-time','报告时间：2026-01-02 12:34',1190,bottom+42,230);
  cells[0].tableDiagnostics={status:'no_structure',mapped:0,unsafe:cells.length};
  return cells;
}
