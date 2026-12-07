import {test} from "node:test";
import assert from "node:assert/strict";
import {sameAndroidWindow,visibleAndroidWindow} from "../src/lib/android-window";
import {screenPointer} from "../src/lib/screen-pointer";

function windowEntry(index:number,id:string,title:string,rect:string,visible=true){
  return `  Window #${index} Window{${id} u0 ${title}}:
    mDisplayId=0 rootTaskId=1
    mHasSurface=true isReadyForDisplay()=true
    Frames: parent=[0,0][900,1600] display=[0,0][900,1600] frame=${rect}
    isVisible=${visible}
`;
}
test("non-overlapping app windows are identified independently and system bars are excluded",()=>{
  const dump=windowEntry(0,"ab01","StatusBar","[0,0][900,36]")+
    windowEntry(1,"ab02","com.pickle.client/.MainActivity","[0,0][440,800]")+
    windowEntry(2,"ab03","com.vooy.mobile/.MainActivity","[450,0][900,800]");
  const pickle=visibleAndroidWindow(dump,"com.pickle.client");
  assert.deepEqual(pickle,{id:"ab02",left:0,top:36,right:440,bottom:800});
  assert.deepEqual(visibleAndroidWindow(dump,"com.vooy.mobile"),{id:"ab03",left:450,top:36,right:900,bottom:800});
  assert.equal(visibleAndroidWindow(dump,"ai.manus.agents"),undefined);
  assert.equal(sameAndroidWindow(pickle!,{...pickle!,left:1}),false);
});
test("another window or a system error obscuring an app rejects its capture",()=>{
  const dump=windowEntry(0,"ab01","com.pickle.client/.MainActivity","[0,0][440,800]")+
    windowEntry(1,"ab02","com.vooy.mobile/.MainActivity","[230,0][900,800]")+
    windowEntry(2,"ab03","ai.manus.agents/.MainActivity","[0,0][900,1600]",false);
  assert.equal(visibleAndroidWindow(dump,"com.vooy.mobile"),undefined);
  assert.equal(visibleAndroidWindow(dump,"ai.manus.agents"),undefined);
  const error=windowEntry(0,"ab04","Application Not Responding: com.android.systemui","[90,200][800,700]");
  assert.equal(visibleAndroidWindow(error+dump,"com.pickle.client"),undefined);
});
test("a visible zero-height Android status bar leaves the app frame available",()=>{
  const bar=windowEntry(0,"930df9f","StatusBar","[0,0][1600,0]");
  const app=windowEntry(1,"15e2c8a","com.pickle.client/com.pickle.client.app.MainActivity","[0,0][1600,900]");
  assert.deepEqual(visibleAndroidWindow(bar+app,"com.pickle.client"),
    {id:"15e2c8a",left:0,top:0,right:1600,bottom:900});
  assert.equal(visibleAndroidWindow(bar.replace("frame=[0,0][1600,0]","frame=unavailable")+app,"com.pickle.client"),undefined);
});
test("only bounded, normalized tap and scroll gestures can be submitted",()=>{
  assert.deepEqual(screenPointer({kind:"tap",x:0.5,y:0.1}),{kind:"tap",x:0.5,y:0.1});
  assert.deepEqual(screenPointer({kind:"scroll",x:0,y:0,delta:-720}),{kind:"scroll",x:0,y:0,delta:-720});
  for(const pointer of [{kind:"tap",x:1,y:0},{kind:"tap",x:0,y:"0"},{kind:"scroll",x:0,y:0,delta:721},{kind:"command",x:0,y:0}]){
    assert.equal(screenPointer(pointer),undefined);
  }
});
