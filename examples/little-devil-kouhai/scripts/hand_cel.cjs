// Fit the cel-painted RGB plate to the existing hand coverage. All dimensions
// are local to the two crops in assets/hand_cel_source.png, before posing.
'use strict';
const clamp=(x,l=0,h=1)=>Math.max(l,Math.min(h,x));
const mix=(a,b,t)=>a+(b-a)*t;
function smooth(a,b,x){const t=clamp((x-a)/(b-a));return t*t*(3-2*t);}
function celPalm(surface,w,h,side,rgb){
  const left=side==='L', [W,H,dx,dy]=left?[455,261,42,25]:[487,258,27,369];
  const width=1132,height=1389;
  if(w!==W||h!==H||rgb.length!==width*height*4)throw Error('Check hand paint registration');
  const dst=Buffer.from(surface),sx=width/542,sy=height/664;
  // Distance to the original cut, only needed in the narrow outline band.
  const dist=new Float32Array(w*h);
  for(let p=0;p<w*h;p++)dist[p]=surface[4*p+3]>=120?32:0;
  for(const d of [1,-1]){
    for(let p=d===1?0:w*h-1;p>=0&&p<w*h;p+=d){
      if(!dist[p])continue;
      let a=dist[p];
      if(p%w!==(d===1?0:w-1))a=Math.min(a,dist[p-d]+1);
      const q=p-d*w;
      if(q>=0&&q<w*h)a=Math.min(a,dist[q]+1,(dist[q-1]??32)+1.414,(dist[q+1]??32)+1.414);
      dist[p]=a;
    }
  }
  for(let x=0;x<w;x++){
    const u=left?x:w-1-x;
    if(u<42)continue;
    const X=(x+dx+.5)*sx-.5;
    let lo=0;
    while(lo<h && surface[4*(lo*w+x)+3]<120)lo++;
    for(let y=lo;y<h;y++){
        const p=y*w+x,i=p*4,edge=dist[p];
        if(edge<=1||!surface[i+3])continue;
        // The two plates differ by less than three pixels along the edges.
        // Register each finger group continuously, including its line starts.
        const shift=left?
            mix(.82,-1.25,smooth(82,213,y)) + smooth(229,249,x)*3*smooth(185,207,y)*(1-smooth(215,250,y))
            + smooth(334,402,x)*(1.8-3.9*smooth(141,198,y)) :
            mix(-.20,-1.4,smooth(88,196,y)) + 1.8*smooth(184,199,y)*(1-smooth(199,232,y))
            - 1.9*(1-smooth(37,111,x))*smooth(162,201,y);
        const Y=(y+dy+shift+.5)*sy-.5;
        const channels=[0,0,0];
        let weight=0;
        for(let ky=Math.floor(Y)-1;ky<=Math.floor(Y)+2;ky++){
          for(let kx=Math.floor(X)-1;kx<=Math.floor(X)+2;kx++){
            const off=4*(ky*width+kx);
            if(rgb[off]<150 && rgb[off]-rgb[off+1]<18)continue;
            const wt=(2-Math.abs(kx-X))*(2-Math.abs(ky-Y));
            for(let k=0;k<3;k++)channels[k]+=wt*rgb[off+k];
            weight+=wt;
          }
        }
        if(weight<5)continue;
        for(let c=0;c<3;c++)channels[c]/=weight;
        // A few distal columns fall off the new silhouette. Keep the
        // existing tapered outlines there, without importing backdrop pixels.
        const tip=smooth(w-34,w-12,u);
        const amt=smooth(1.5,4,edge)*smooth(42,80,u);
        const base=[251,230,233];
        // Taper the pale crease ends that can briefly emerge beside a braid.
        let ink=1;
        if(left){
          const start=y<64?293:y<120?298:287;
          if(y<167)ink=smooth(start-1,start+16,x);
          else if(y<205&&x<245)ink=.28+.72*smooth(228,242,x);
        }else if(y>148 && x>85 && x<240){
          ink=1-.39*smooth(129,163,x)*(1-smooth(188,206,y));
          if(x<152 && y<200 && y>176){
            const shade=smooth(109,127,x)*(1-smooth(129,152,x));
            ink*=1-.45*shade;
          }
        }
        for(let k=0;k<3;k++)channels[k]=mix(base[k],channels[k],ink);
        // Small warm bounce under the hair. No knuckle, tendon or thenar
        // shading is sampled from the old interior.
        const rim=(1-smooth(1,9,edge))*(1-smooth(0,30,y-lo));
        const top=1-smooth(.03,.46,y/h);
        const low=(left?smooth(153,242,y):smooth(174,255,y))*(1-smooth(2,14,edge));
        const tone=top*.69+rim*.42+tip*.15+low*.38;
        const pigment=[channels[0]+3-tone*3,channels[1]-3-tone*23,channels[2]-3-tone*17];
        for(let k=0;k<3;k++)dst[i+k]=Math.round(clamp(mix(surface[i+k],pigment[k],amt),0,255));
    }
  }
  return dst;
}
module.exports={celPalm};
