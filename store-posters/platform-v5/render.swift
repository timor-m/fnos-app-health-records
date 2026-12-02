import AppKit
import Foundation
let root=URL(fileURLWithPath:#filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
func col(_ hex:UInt32,_ alpha:CGFloat=1)->NSColor { NSColor(srgbRed:CGFloat((hex>>16)&255)/255,green:CGFloat((hex>>8)&255)/255,blue:CGFloat(hex&255)/255,alpha:alpha) }
struct Page {
 let id:String;let slug:String;let label:String;let top:String;let first:String;let second:String;let support:String;let pills:[String];let subhead:String
}
let pages=[
 Page(id:"01",slug:"overview",label:"健康概览",top:"让关心，有据可循",first:"全家健康",second:"一处掌握",support:"把报告、日常监测与复查提醒\n收进家人的专属健康档案",pills:["NAS 私有存储","家人分别建档"],subhead:"从每份报告，到每次复查"),
 Page(id:"02",slug:"records",label:"分类记录",top:"生活里的健康线索，都有位置",first:"点滴记录",second:"有迹可循",support:"报告、用药与日常监测\n沿着时间，汇成清晰的健康记录",pills:["多类记录归档","按时间回看"],subhead:"每一条记录，都有来处"),
 Page(id:"03",slug:"report-detail",label:"报告解析",top:"复杂的报告，读得更清楚",first:"报告重点",second:"清晰呈现",support:"AI 辅助整理报告内容\n指标、参考区间与原件相互核对",pills:["AI 辅助整理","保留原件核对"],subhead:"从报告原文，到关键指标"),
 Page(id:"04",slug:"trends",label:"指标趋势",top:"关心每一次检查，也看长期变化",first:"历次指标",second:"变化可见",support:"把分散的检查结果连成趋势\n关注关键指标，对照每一次变化",pills:["历次结果对照","关键指标关注"],subhead:"让时间，呈现健康的变化"),
 Page(id:"05",slug:"health-process",label:"健康历程",top:"检查之后的关心，也持续记录",first:"复查进展",second:"一路串联",support:"关联报告、检查与复查提醒\n把每一步照护，留在同一段历程里",pills:["关联检查报告","记录复查进展"],subhead:"每一段历程，都能回看")
]
for format in ["pc","mobile","tablet"] {
 let mobile=format=="mobile",tablet=format=="tablet"
 for page in pages {
 let w:CGFloat=mobile ? 750:1920,h:CGFloat=mobile ? 1624:tablet ? 1440:1080
 let pixelW=tablet ? 1600:Int(w),pixelH=tablet ? 1200:Int(h)
 let rep=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:pixelW,pixelsHigh:pixelH,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
 NSGraphicsContext.saveGraphicsState();let context=NSGraphicsContext(bitmapImageRep:rep)!;NSGraphicsContext.current=context
 if tablet {context.cgContext.scaleBy(x:1600/1920,y:1600/1920)}
 func rect(_ x:CGFloat,_ y:CGFloat,_ ww:CGFloat,_ hh:CGFloat)->NSRect {NSRect(x:x,y:h-y-hh,width:ww,height:hh)}
 func box(_ x:CGFloat,_ y:CGFloat,_ ww:CGFloat,_ hh:CGFloat,_ r:CGFloat,_ c:NSColor) {c.setFill();NSBezierPath(roundedRect:rect(x,y,ww,hh),xRadius:r,yRadius:r).fill()}
 func text(_ s:String,_ x:CGFloat,_ y:CGFloat,_ ww:CGFloat,_ hh:CGFloat,_ size:CGFloat,_ c:NSColor,_ serif:Bool=false){let p=NSMutableParagraphStyle();p.lineSpacing=8;NSAttributedString(string:s,attributes:[.font:NSFont(name:serif ? "STSongti-SC-Bold":"PingFangSC-Regular",size:size)!, .foregroundColor:c,.paragraphStyle:p]).draw(in:rect(x,y,ww,hh))}
 let ink=col(0x17493F),green=col(0x31856F),muted=col(0x60756B)
 col(0xF8F8F2).setFill();NSRect(x:0,y:0,width:w,height:h).fill()
 let cg=context.cgContext
 let grad=CGGradient(colorsSpace:CGColorSpaceCreateDeviceRGB(),colors:[col(0xD3E8DA,0.7).cgColor,col(0xF8F8F2,0).cgColor] as CFArray,locations:[0,1])!
 cg.drawRadialGradient(grad,startCenter:CGPoint(x:0,y:h),startRadius:0,endCenter:CGPoint(x:0,y:h),endRadius:mobile ? 1000:1300,options:[])
 let pad:CGFloat=mobile ? 44:64
 let logo=NSImage(contentsOf:root.appendingPathComponent("packages/ui/src/assets/app-icon.png"))!
 logo.draw(in:rect(pad,mobile ? 36:52,mobile ? 52:64,mobile ? 52:64))
 text("健康档案",pad+(mobile ? 68:84),mobile ? 41:57,340,70,mobile ? 30:38,ink,true)
 if mobile {
  text(page.first+"，"+page.second,pad,122,670,96,62,ink,true)
  text(page.support,pad,215,662,86,24,muted)
 } else if tablet {
  text(page.first+"，"+page.second,pad,155,1780,130,90,ink,true)
  text(page.support.replacingOccurrences(of:"\n",with:"，"),pad,284,1780,60,28,muted)
 } else {
  text(page.top,pad,240,490,80,23,green)
  text(page.first,pad,325,490,124,92,ink,true)
  text(page.second,pad,440,490,124,92,green,true)
  text(page.support,pad,593,490,112,25,muted)
  text(page.label+"  /  "+page.id,630,60,1200,40,20,muted)
  text(page.subhead,630,105,1200,70,37,ink,true)
 }
 if !tablet {
  let py:CGFloat=mobile ? 306:768
  for (i,label) in page.pills.enumerated() {
   let px=pad+CGFloat(i)*(mobile ? 216:224)
   box(px,py,mobile ? 204:210,40,20,col(0xDFECE1))
   text(label,px+16,py+6,mobile ? 180:188,32,mobile ? 20:21,ink)
  }
 }
 let image=NSImage(contentsOf:root.appendingPathComponent("snapshot/\(mobile ? "mobile":"pc")/\(page.id)-\(page.slug).jpg"))!
 let sw:CGFloat=mobile ? 552:tablet ? 1600:1240
 let sh=sw*(mobile ? 932.0/430.0:1000.0/1600.0)
 let sx:CGFloat=mobile ? 99:tablet ? 160:620,sy:CGFloat=mobile ? 360:tablet ? 360:190
 let frame=rect(sx,sy,sw,sh),outer=NSBezierPath(roundedRect:frame.insetBy(dx:-8,dy:-8),xRadius:mobile ? 32:24,yRadius:mobile ? 32:24)
 NSGraphicsContext.saveGraphicsState();let shadow=NSShadow();shadow.shadowColor=col(0x133D33,0.13);shadow.shadowBlurRadius=28;shadow.shadowOffset=NSSize(width:0,height:-10);shadow.set();NSColor.white.setFill();outer.fill();NSGraphicsContext.restoreGraphicsState()
 NSGraphicsContext.saveGraphicsState();NSBezierPath(roundedRect:frame,xRadius:mobile ? 26:18,yRadius:mobile ? 26:18).addClip();image.draw(in:frame);NSGraphicsContext.restoreGraphicsState()
 let fy=h-(mobile ? 43:50)
 text(page.label+" / "+page.id,pad,fy,400,36,mobile ? 17:20,muted)
 text("虚构资料 · 功能展示",mobile ? 470:w-350,fy,300,36,mobile ? 16:18,muted)
 NSGraphicsContext.restoreGraphicsState()
 let dest=root.appendingPathComponent("store-posters/platform-v5/\(format)/\(page.id)-\(page.slug).png")
 try FileManager.default.createDirectory(at:dest.deletingLastPathComponent(),withIntermediateDirectories:true)
 try rep.representation(using:.png,properties:[:])!.write(to:dest)
 print(dest.path)
 }
}
