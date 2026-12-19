// Scan the complete turn before selecting a segment or removing a link.
// Paths are never evidence and redaction never relaxes the write policy.
import {sensitiveContent,safeText} from './base.mjs'
import {summaryRestriction,sanitizedInput} from './intent.mjs'
import {hasLocalPath,clipboardHeading,unexplainedDigits,privateText} from './local-paths.mjs'

const pathRef=/(?:\[[^\]\n]{0,200}\]\(\s*(?:[A-Za-z]:[\\/]|\/|file:|\\\\)|(?:file:\/+|[a-z]:[\\/]|\\\\|(?<![\p{L}\d./])\/(?=[^/\s]+\/)))[^\n\r。，；！？,;|<>()\x60"'\]]*\)?/giu
const plainUrl=/https?:\/\/[^\s<>"'。，；！？)]+/giu

export function temporaryText(p,text,{answer=false}={}){
  if(typeof text!=='string'||!text.trim()||text.length>(answer?512*1024:64000))return null
  const clean=text.normalize('NFKC').replace(/[\u200b-\u200f\ufeff]/gu,'')
  if(/[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069]/u.test(clean)||
    sensitiveContent(clean)||privateText.test(clean)||/账号|账户|[a-z0-9+/_-]{43}=/iu.test(clean)||summaryRestriction(clean))return null
  let checked=clean
  if(hasLocalPath(clean)||clipboardHeading.test(clean)){
    const masked=sanitizedInput(clean,p.category)
    if(!masked)return null
    checked=text=masked.replaceAll('□',' ')
  }
  // Preserve scientific sample counts only in bounded, labelled positions.
  // A date in a result directory is removed with the path. Keep checking
  // numbers outside directory components, even on the same line.
  checked=checked.replace(pathRef,m=>m.replace(/[^\\/\s]+/gu,(part,i)=>
    /[\\/]/u.test(m[i+part.length]??'')?' ':part))
  if(unexplainedDigits(checked,p.category))return null
  const stripped=text.replace(plainUrl,' ').replace(pathRef,' ')
  try{safeText(stripped)}catch{return null}
  return stripped.trim()?stripped:null
}

export function segments(text){
  if(text.length<=1000)return [text]
  const parts=[text.slice(0,500),text.slice(-500)]
  if(text.length>2000)parts.push(text.slice((text.length>>1)-250,(text.length>>1)+250))
  return parts
}
