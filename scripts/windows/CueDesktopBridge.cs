using System;
using System.Linq;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Automation.Text;
using System.Diagnostics;

// Pinned Cue conversation only. The runtime persists dispatch intent before
// invoking this helper. No coordinates, general scripting, or arbitrary apps.
internal static class CueDesktopBridge {
 static string Norm(string s){return System.Text.RegularExpressions.Regex.Replace(s??"",@"\s+"," ").Trim();}
 static string Value(AutomationElement e){object p;return e!=null&&e.TryGetCurrentPattern(ValuePattern.Pattern,out p)?((ValuePattern)p).Current.Value:null;}
 static string Text(AutomationElement e){object p;return e.TryGetCurrentPattern(TextPattern.Pattern,out p)?((TextPattern)p).DocumentRange.GetText(-1):null;}
 static string Messages(AutomationElement doc,AutomationElement edit){var pattern=(TextPattern)doc.GetCurrentPattern(TextPattern.Pattern);var range=pattern.DocumentRange.Clone();var composer=pattern.RangeFromChild(edit);range.MoveEndpointByRange(TextPatternRangeEndpoint.End,composer,TextPatternRangeEndpoint.Start);return range.GetText(-1);}
 static bool Inside(AutomationElement child,AutomationElement parent){for(var item=child;item!=null;item=TreeWalker.RawViewWalker.GetParent(item))if(Automation.Compare(item,parent))return true;return false;}
 // Cue places its avatar immediately before an incoming text bubble. Owner
 // messages have no avatar there. A pasted AH-DONE from the owner is not proof.
 static bool Incoming(AutomationElement e){var previous=TreeWalker.ControlViewWalker.GetPreviousSibling(e);return previous!=null&&previous.Current.ControlType==ControlType.Image;}
 static bool ReplyHeader(string name,string id){
  if(String.IsNullOrEmpty(id))return false;
  var text=Norm(name);var header="AH-DONE "+id+" Cue";
  if(text.StartsWith("[FROM:Cue] "))text=text.Substring(11);
  // Markdown may split the header into adjacent text nodes. The first node
  // still has to start the envelope; BubbleText reads the rest of that bubble.
  return text=="AH-DONE"||text==header||text.StartsWith(header+" ");
 }
 // Markdown paragraphs and inline code are separate text siblings inside one
 // observed bubble. Stop at its action controls; never read the composer.
 static string BubbleText(TextPattern pattern,AutomationElement first,TextPatternRange composer,TextPatternRange[] boundaries){
  var range=pattern.RangeFromChild(first);var end=composer.Clone();
  foreach(var boundary in boundaries){
   if(boundary.CompareEndpoints(TextPatternRangeEndpoint.Start,range,TextPatternRangeEndpoint.End)>=0&&
      boundary.CompareEndpoints(TextPatternRangeEndpoint.Start,end,TextPatternRangeEndpoint.Start)<0)end=boundary;
  }
  range.MoveEndpointByRange(TextPatternRangeEndpoint.End,end,TextPatternRangeEndpoint.Start);
  return range.GetText(-1).Trim();
 }
 static int Main(string[] args){Console.InputEncoding=new UTF8Encoding(false,true);Console.OutputEncoding=new UTF8Encoding(false);try{
  var json=new JavaScriptSerializer{MaxJsonLength=1000000};
  var input=json.Deserialize<System.Collections.Generic.Dictionary<string,string>>(Console.In.ReadToEnd());
  string target=input.ContainsKey("target")?input["target"]:"",action=input["action"];
  const string targetPattern=@"^cue://desktop/app/agents/[A-Za-z0-9_-]{8,80}$";
  if(action!="discover"&&!System.Text.RegularExpressions.Regex.IsMatch(target,targetPattern))throw new Exception("Cue conversation binding required.");
  var candidates=Process.GetProcessesByName("Cue").Where(p=>p.MainWindowHandle!=IntPtr.Zero).ToArray();
  if(candidates.Length!=1)throw new Exception("Exactly one Cue window required.");
  var root=AutomationElement.FromHandle(candidates[0].MainWindowHandle);
  var docs=root.FindAll(TreeScope.Descendants,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Document)).Cast<AutomationElement>().Where(e=>action=="discover"?System.Text.RegularExpressions.Regex.IsMatch(Value(e)??"",targetPattern):Value(e)==target).ToArray();
  if(docs.Length!=1)throw new Exception("Pinned Cue conversation is not open.");
  var doc=docs[0];var edits=doc.FindAll(TreeScope.Descendants,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Edit)).Cast<AutomationElement>().Where(e=>e.Current.Name.EndsWith("에게 메시지 보내기")).ToArray();
  if(edits.Length!=1)throw new Exception("Cue composer required.");
  if(action=="discover"){Console.Write(json.Serialize(new{ready=true,target=Value(doc)}));return 0;}
  var edit=edits[0];string draft=Value(edit)??"",placeholder=edit.Current.Name;
  if(draft.Trim()==placeholder.Trim())draft="";
  string body=input.ContainsKey("body")?input["body"]:"",id=input.ContainsKey("id")?input["id"]:"";
  bool recoverableEncoding=body.Length>0&&Norm(draft)==Norm(Encoding.GetEncoding(949).GetString(Encoding.UTF8.GetBytes(body)));
  if(action!="inspect"&&(!System.Text.RegularExpressions.Regex.IsMatch(id,@"^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$")||!body.StartsWith("request_id: "+id+"\n")||body.Length>12000))throw new Exception("Scoped request required.");
  bool outgoing=body.Length>0&&Norm(Messages(doc,edit)).Contains(Norm(body));
  if(action=="prepare"){
   if(outgoing)throw new Exception("Request already visible; observe instead.");
   if(draft.Length>0&&Norm(draft)!=Norm(body)&&!recoverableEncoding)throw new Exception("Existing Cue draft preserved.");
   ((ValuePattern)edit.GetCurrentPattern(ValuePattern.Pattern)).SetValue(body);
   for(int n=0;n<12&&Norm(Value(edit))!=Norm(body);n++)System.Threading.Thread.Sleep(75);
   draft=Value(edit)??"";
   if(Norm(draft)!=Norm(body))throw new Exception("Cue input mismatch; not sent.");
  }else if(action=="send"){
   if(outgoing)throw new Exception("Request already visible; not sent again.");
   if(Norm(draft)!=Norm(body))throw new Exception("Cue draft changed; not sent.");
   // Email approval cards in the history also contain a Send button. Only
   // the immediate composer container may supply the chat send action.
   var composer=TreeWalker.ControlViewWalker.GetParent(edit);
   if(composer==null||Automation.Compare(composer,doc)||!Inside(composer,doc))throw new Exception("Cue composer container is unavailable; not sent.");
   var buttons=composer.FindAll(TreeScope.Descendants,new AndCondition(new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Button),new PropertyCondition(AutomationElement.NameProperty,"보내기"))).Cast<AutomationElement>().Where(e=>e.Current.IsEnabled&&!Inside(e,edit)).ToArray();
   if(buttons.Length!=1)throw new Exception("Cue send action is unavailable; not sent.");
   ((InvokePattern)buttons[0].GetCurrentPattern(InvokePattern.Pattern)).Invoke();
   for(int n=0;n<12&&!Norm(Messages(doc,edit)).Contains(Norm(body));n++)System.Threading.Thread.Sleep(75);
   draft=Value(edit)??"";
   outgoing=Norm(Messages(doc,edit)).Contains(Norm(body));
  }else if(action!="inspect")throw new Exception("Unsupported bridge action.");
  // Read only incoming completion candidates for this request. Expanding every
  // historical bubble repeatedly made a healthy window exceed the IPC budget.
  var rows=new System.Collections.Generic.List<object>();bool collecting=false;
  TextPattern pattern=null;TextPatternRange composerRange=null;TextPatternRange[] boundaries=null;
  foreach(AutomationElement e in doc.FindAll(TreeScope.Descendants,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Text))){
   var name=e.Current.Name;bool header=ReplyHeader(name,id);
   if(!collecting&&!header)continue;
   if(Inside(e,edit)||!Incoming(e))continue;
   if(!header&&Norm(name).StartsWith("AH-DONE ")){collecting=false;continue;}
   if(header)collecting=true;
   if(pattern==null){
    pattern=(TextPattern)doc.GetCurrentPattern(TextPattern.Pattern);composerRange=pattern.RangeFromChild(edit);
    boundaries=doc.FindAll(TreeScope.Descendants,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Button)).Cast<AutomationElement>().Select(button=>pattern.RangeFromChild(button)).ToArray();
   }
   var text=BubbleText(pattern,e,composerRange,boundaries);rows.Add(new{name,text});
   if(System.Text.RegularExpressions.Regex.IsMatch(text,@"(?m)^AH-END\s*$"))collecting=false;
  }
  Console.Write(json.Serialize(new{ready=true,target,draft,recoverableEncoding,prepared=Norm(draft)==Norm(body),outgoing,rows=rows}));return 0;
 }catch(Exception e){Console.Error.Write(e.Message);return 1;}}
}
