// Fixed composition, seeded details so that the landscape stays still on resize.
const canvas = document.getElementById('scene')
canvas.width = 2000
canvas.height = 1200
const ctx = canvas.getContext('2d')
let seed = 193
function rnd() {
  seed = (seed * 16807) % 2147483647
  return seed / 2147483647
}
function gradient(top, bottom, colors) {
  const g = ctx.createLinearGradient(0, top, 0, bottom)
  colors.forEach((c,i) => g.addColorStop(i / (colors.length - 1), c))
  return g
}
function fill(color,x,y,w,h) {
  ctx.fillStyle = color
  ctx.fillRect(x,y,w,h)
}
fill(gradient(0,710,['#25294e','#60598a','#af7e9f','#fcab92','#ffcf98']),0,0,2000,710)
for(let i=0;i<380;i++) {
  fill('rgba(255,244,218,'+rnd()*.8+')',rnd()*2000,rnd()*380,1.8,1.8)
}
const glow = ctx.createRadialGradient(1030,620,20,1030,620,480)
glow.addColorStop(0,'#ffde9a')
glow.addColorStop(1,'#ff947000')
fill(glow,0,0,2000,710)
ctx.fillStyle = '#fff3c9'
ctx.beginPath()
ctx.arc(1030,608,60,0,Math.PI*2)
ctx.fill()
for(let i=0;i<64;i++){
  const x = rnd()*2000, y = 220+rnd()*360
  ctx.fillStyle = '#ffccb31c'
  ctx.beginPath()
  ctx.ellipse(x,y,30+rnd()*185,1+rnd()*5,-.025,0,Math.PI*2)
  ctx.fill()
}
function pine(x,y,h,color) {
  fill(color,x-h*.012,y-h,h*.024,h)
  ctx.beginPath()
  ctx.moveTo(x,y-h)
  for(const side of [1,-1]){
    for(let i=0;i<24;i++){
      const n = (side===1 ? i : 23-i)/24
      const w = (.03+n*.19)*h*(.55+rnd()*.45)
      ctx.lineTo(x+side*w,y-h*(1-n*.92))
      ctx.lineTo(x+side*w*.36,y-h*(1-n*.89))
    }
    ctx.lineTo(x,side===1 ? y : y-h)
  }
  ctx.fillStyle=color
  ctx.fill()
}
function ridge(points,color,rough,trees=0) {
  let noise = 0
  for(let x=0;x<2000;x++){
    const u = x/2000*(points.length-1), i=Math.floor(u)
    noise = noise*.96+(rnd()-.5)*rough
    const y = points[i]+(points[i+1]-points[i])*(u-i)+noise
    fill(color,x,y,1,710-y)
    if(trees && rnd()<.36) pine(x,y+3,rnd()*trees*Math.min(1,(710-y)/50),color)
  }
}
ridge([375,392,470,418,494,530,574,538,606,651,611,590,500,531,455,425,342],'#be7887',4)
ridge([426,384,491,498,558,613,590,627,655,672,625,649,570,510,535,406,446],'#875e81',3)
ridge([420,490,517,597,630,641,684,699,685,646,598,572,450],'#574b74',2,14)
ridge([502,566,599,635,658,682,720,720,720,688,664,659,621,563,520],'#343554',1,38)
ctx.save()
ctx.translate(0,1420)
ctx.scale(1,-1)
ctx.drawImage(canvas,0,0)
ctx.restore()
fill(gradient(710,1200,['#f9a58d33','#34315566','#10152aee']),0,710,2000,490)
for(let i=0;i<5000;i++){
  const y=rnd()*480, x=rnd()*2000
  const sun=Math.abs(x-1030)<(24+y*.42)*rnd()
  fill(sun?'#ffe9b695':rnd()<.5?'#15183424':'#ffceba22',x,710+y,2+rnd()*60,1+rnd()*2)
}
for(const side of [1,-1]){
  ctx.save()
  if(side<0){ctx.translate(2000,0);ctx.scale(-1,1)}
  for(let j=0;j<2;j++){
    const c=j?'#11172d':'#21263f'
    const end= (side>0?570:480)-j*170
    for(let x=0;x<end;x++){
      const t=x/end
      const y=715+100*t+j*100+10*Math.sin(x/55)
      fill(c,x,y,1,1200-y)
      if(rnd()<.23)pine(x,y+6,(1-t)**.85*(60+rnd()*380+j*175),c)
    }
  }
  ctx.restore()
}
const pixels=ctx.getImageData(0,0,2000,1200)
for(let i=0;i<pixels.data.length;i+=4){
  const n=(rnd()-.5)*13
  for(let j=0;j<3;j++)pixels.data[i+j]+=n
}
ctx.putImageData(pixels,0,0)
