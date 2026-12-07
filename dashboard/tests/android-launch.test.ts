import {test} from 'node:test';
import assert from 'node:assert/strict';
import {launchAndroidApp} from '../src/lib/android-launch';

test('launches only the resolved app activity without a random-input driver or force-stop',async()=>{
  const calls:string[][]=[];
  await launchAndroidApp('com.vooy.mobile',async args=>{
    calls.push(args);
    return {stdout:calls.length===1?'priority=0\ncom.vooy.mobile/.MainActivity\n':'Warning: Activity not started, intent has been delivered to currently running top-most instance.'};
  });
  assert.equal(calls.length,2);
  assert.deepEqual(calls[1],['shell','am','start','-a','android.intent.action.MAIN','-c','android.intent.category.LAUNCHER','-n','com.vooy.mobile/.MainActivity']);
});

test('ambiguous or foreign launcher resolutions cannot open a different app',async()=>{
  for(const output of ['No activity found','other.app/.MainActivity','com.pickle.client/.One\ncom.pickle.client/.Two']){
    let calls=0;
    await assert.rejects(launchAndroidApp('com.pickle.client',async()=>{calls++;return{stdout:output};}),/Android 앱 열기 실패/);
    assert.equal(calls,1);
  }
});

test('a failed app launch is not repeated and a zero exit code cannot conceal Android errors',async()=>{
  for(const fail of ['timeout','Error type 3\nError: Activity class does not exist.']){
    let calls=0;
    await assert.rejects(launchAndroidApp('com.pickle.client',async()=>{
      calls++;
      if(calls===1)return{stdout:'com.pickle.client/.MainActivity'};
      if(fail==='timeout')throw Error('timed out');
      return {stdout:fail};
    }),/Android 앱 열기 실패/);
    assert.equal(calls,2);
  }
});
