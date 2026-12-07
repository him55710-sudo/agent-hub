import type {ProjectRun} from "./project-plan";

export function submissionReceipt(run?:ProjectRun) {
  const step=run?.stages.findLast(s=>s.role==="Pickle" && s.status==="done");
  const body=step?.result || step?.nativeReply || "";
  for(const line of body.split(/\r?\n/)) {
    const value=line.match(/^RECEIPT\s+(.+)$/i)?.[1].trim();
    if(!value)continue;
    if(/^https:\/\/[a-z\d.-]+\.[a-z]{2,}(?:\/[^\s]*)?$/i.test(value))return value;
    const id=value.match(/^ID\s+([A-Z\d][A-Z\d._/-]{2,79})$/i)?.[1];
    if(id && /\d/.test(id))return id;
  }
}

