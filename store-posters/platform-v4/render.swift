import AppKit
import Foundation
let root=URL(fileURLWithPath:#filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
func col(_ hex:UInt32,_ alpha:CGFloat=1)->NSColor { NSColor(srgbRed:CGFloat((hex>>16)&255)/255,green:CGFloat((hex>>8)&255)/255,blue:CGFloat(hex&255)/255,alpha:alpha) }
struct Page {
 let id:String;let slug:String;let label:String;let top:String;let first:String;let second:String;let support:String;let pills:[String];let subhead:String;let detail:String;let side:String;let points:String;let crop:CGRect
}
let pages=[
 Page(id:"01",slug:"overview",label:"健康概览",top:"让关心，有据可循",first:"全家健康",second:"一处掌握",support:"把报告、日常监测与复查提醒\n收进家人的专属健康档案",pills:["NAS 私有存储","家人分别建档"],subhead:"从每份报告，到每次复查",detail:"值得记住的事，及时提醒",side:"一眼看全",points:"报告归档\n日常监测\n复查提醒",crop:CGRect(x:270,y:148,width:1260,height:144)),
 Page(id:"02",slug:"records",label:"分类记录",top:"生活里的健康线索，都有位置",first:"点滴记录",second:"有迹可循",support:"报告、用药与日常监测\n沿着时间，汇成清晰的健康记录",pills:["多类记录归档","按时间回看"],subhead:"每一条记录，都有来处",detail:"报告与用药，分类汇集",side:"有序归档",points:"报告原件\n用药记录\n监测数据",crop:CGRect(x:280,y:452,width:1260,height:138)),
 Page(id:"03",slug:"report-detail",label:"报告解析",top:"复杂的报告，读得更清楚",first:"报告重点",second:"清晰呈现",support:"AI 辅助整理报告内容\n指标、参考区间与原件相互核对",pills:["AI 辅助整理","保留原件核对"],subhead:"从报告原文，到关键指标",detail:"保留来源，支持人工校对",side:"重点清晰",points:"AI 整理\n指标汇总\n原件核对",crop:CGRect(x:758,y:605,width:730,height:140)),
 Page(id:"04",slug:"trends",label:"指标趋势",top:"关心每一次检查，也看长期变化",first:"历次指标",second:"变化可见",support:"把分散的检查结果连成趋势\n关注关键指标，对照每一次变化",pills:["历次结果对照","关键指标关注"],subhead:"让时间，呈现健康的变化",detail:"历次数据连成线，变化更直观",side:"长期对照",points:"指标关注\n变化趋势\n历次记录",crop:CGRect(x:320,y:427,width:1160,height:140)),
 Page(id:"05",slug:"health-process",label:"健康历程",top:"检查之后的关心，也持续记录",first:"复查进展",second:"一路串联",support:"关联报告、检查与复查提醒\n把每一步照护，留在同一段历程里",pills:["关联检查报告","记录复查进展"],subhead:"每一段历程，都能回看",detail:"关联原报告，回看检查与复查",side:"一路回看",points:"关联报告\n复查提醒\n历程回顾",crop:CGRect(x:292,y:471,width:1248,height:95))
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
 func text(_ s:String,_ x:CGFloat,_ y:CGFloat,_ ww:CGFloat,_ hh:CGFloat,_ size:CGFloat,_ c:NSColor,_ serif:Bool=false,_ bold:Bool=false){let p=NSMutableParagraphStyle();p.lineSpacing=8;NSAttributedString(string:s,attributes:[.font:NSFont(name:serif ? "STSongti-SC-Bold":bold ? "PingFangSC-Semibold":"PingFangSC-Regular",size:size)!, .foregroundColor:c,.paragraphStyle:p]).draw(in:rect(x,y,ww,hh))}
 let dark=col(0x103F38),mint=col(0xBDE8CC),cream=col(0xF4F2E9),ink=col(0x17493F)
 cream.setFill();NSRect(x:0,y:0,width:w,height:h).fill()
 box(0,0,mobile ? w:826,mobile ? 626:h,0,dark)
 let cg=context.cgContext
 let grad=CGGradient(colorsSpace:CGColorSpaceCreateDeviceRGB(),colors:[col(0x3C8069,0.55).cgColor,col(0x103F38,0).cgColor] as CFArray,locations:[0,1])!
 cg.drawRadialGradient(grad,startCenter:CGPoint(x:mobile ? 700:740,y:h-300),startRadius:0,endCenter:CGPoint(x:mobile ? 700:740,y:h-300),endRadius:620,options:[])
 // Quiet contour rings give depth without competing with the real interface.
 for i in 0..<2 {let d:CGFloat=CGFloat(i)*100;let path=NSBezierPath(ovalIn:rect(mobile ? 390-d:470-d,mobile ? 80-d:300-d,600+d*2,600+d*2));col(0xBDE8CC,0.09).setStroke();path.lineWidth=1;path.stroke()}
 let pad:CGFloat=mobile ? 44:64
 let logo=NSImage(contentsOf:root.appendingPathComponent("packages/ui/src/assets/app-icon.png"))!
 logo.draw(in:rect(pad,mobile ? 40:52,mobile ? 54:64,mobile ? 54:64))
 text("健康档案",pad+(mobile ? 72:84),mobile ? 45:57,340,70,mobile ? 31:38,.white,true)
 text(page.top,pad,mobile ? 134:tablet ? 384:234,650,50,mobile ? 23:27,mint)
 text(page.first,pad,mobile ? 178:tablet ? 444:294,750,140,mobile ? 78:110,.white,true)
 text(page.second,pad,mobile ? 278:tablet ? 582:432,750,140,mobile ? 78:110,mint,true)
 text(page.support,pad,mobile ? 392:tablet ? 755:605,mobile ? 662:670,110,mobile ? 24:30,col(0xD4E4D9))
 func pill(_ label:String,_ x:CGFloat,_ y:CGFloat,_ ww:CGFloat) {box(x,y,ww,mobile ? 40:48,24,col(0xFFFFFF,0.09));text(label,x+18,y+6,ww-24,40,mobile ? 19:21,col(0xDDEDE1))}
 pill(page.pills[0],pad,mobile ? 502:tablet ? 913:763,mobile ? 178:200)
 pill(page.pills[1],pad+(mobile ? 192:216),mobile ? 502:tablet ? 913:763,mobile ? 178:200)
 let image=NSImage(contentsOf:root.appendingPathComponent("snapshot/\(mobile ? "mobile":"pc")/\(page.id)-\(page.slug).jpg"))!
 func shot(_ image:NSImage,_ x:CGFloat,_ y:CGFloat,_ ww:CGFloat,_ hh:CGFloat,_ radius:CGFloat) {
  let frame=rect(x,y,ww,hh),outer=NSBezierPath(roundedRect:frame.insetBy(dx:-8,dy:-8),xRadius:radius+6,yRadius:radius+6)
  NSGraphicsContext.saveGraphicsState();let shadow=NSShadow();shadow.shadowColor=col(0x133D33,0.2);shadow.shadowBlurRadius=35;shadow.shadowOffset=NSSize(width:0,height:-16);shadow.set();NSColor.white.setFill();outer.fill();NSGraphicsContext.restoreGraphicsState()
  NSGraphicsContext.saveGraphicsState();NSBezierPath(roundedRect:frame,xRadius:radius,yRadius:radius).addClip();image.draw(in:frame);NSGraphicsContext.restoreGraphicsState()
 }
 if mobile {
  // Full, uncropped mobile UI; the frame overlaps the two color fields.
  let ww:CGFloat=436,hh:CGFloat=436*932/430
  shot(image,264,581,ww,hh,26)
  text(page.id,44,700,180,110,74,ink,true)
  box(46,818,40,3,1,col(0x3C8F73))
  text(page.side,44,855,210,70,30,ink,true)
  text(page.points,44,929,210,185,24,col(0x547067))
  text(page.label+"  /  "+page.id,44,1553,350,38,19,ink)
  text("虚构资料 · 功能展示",430,1553,290,38,17,col(0x6B7D71))
 } else {
  text("家庭健康管理  /  "+page.id,904,tablet ? 180:72,900,40,20,col(0x6C8475))
  text(page.subhead,904,tablet ? 234:126,950,80,45,ink,true)
  shot(image,902,tablet ? 380:242,958,598.75,17)
  // Magnify a real UI detail rather than inventing a dashboard widget.
  let raw=NSBitmapImageRep(data:try! Data(contentsOf:root.appendingPathComponent("snapshot/pc/\(page.id)-\(page.slug).jpg")))!
  let cropped=raw.cgImage!.cropping(to:page.crop)!
  let detail=NSImage(cgImage:cropped,size:NSSize(width:page.crop.width,height:page.crop.height))
  box(858,tablet ? 944:806,1000,172,22,.white)
  text(page.detail,882,tablet ? 962:824,900,48,25,ink,true)
  let detailScale=min(950/page.crop.width,108.5/page.crop.height)
  detail.draw(in:rect(882,tablet ? 1008:870,page.crop.width*detailScale,page.crop.height*detailScale))
  text("虚构资料 · 仅作功能展示",1530,h-58,330,36,18,col(0x6B7D71))
 }
 NSGraphicsContext.restoreGraphicsState()
 let dest=root.appendingPathComponent("store-posters/platform-v4/\(format)/\(page.id)-\(page.slug).png")
 try FileManager.default.createDirectory(at:dest.deletingLastPathComponent(),withIntermediateDirectories:true)
 try rep.representation(using:.png,properties:[:])!.write(to:dest)
 print(dest.path)
}
}
