import AppKit
let folder = URL(fileURLWithPath: "Studio.iconset")
try FileManager.default.createDirectory(at:folder,withIntermediateDirectories:true)
for points in [16,32,128,256,512] {
 for scale in [1,2] {
 let n=points*scale
 let rep=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:n,pixelsHigh:n,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
 NSGraphicsContext.current=NSGraphicsContext(bitmapImageRep:rep)
 let c=NSGraphicsContext.current!.cgContext
 c.scaleBy(x:CGFloat(n)/1024,y:CGFloat(n)/1024)
 let rect=NSBezierPath(roundedRect:NSRect(x:81,y:81,width:862,height:862),xRadius:200,yRadius:200)
 NSGradient(starting:NSColor(srgbRed:0.28,green:0.16,blue:0.83,alpha:1),ending:NSColor(srgbRed:0.61,green:0.43,blue:1,alpha:1))!.draw(in:rect,angle:65)
 NSColor.white.setStroke()
 c.translateBy(x:512,y:512)
 for _ in 0..<3 {
 let ring=NSBezierPath(roundedRect:NSRect(x:-106,y:-290,width:212,height:580),xRadius:106,yRadius:106)
 ring.lineWidth=58;ring.stroke();c.rotate(by:.pi/3)
 }
 NSGraphicsContext.current=nil
 let name="icon_\(points)x\(points)"+(scale==2 ? "@2x":"")+".png"
 try rep.representation(using:.png,properties:[:])!.write(to:folder.appendingPathComponent(name))
 }
}
