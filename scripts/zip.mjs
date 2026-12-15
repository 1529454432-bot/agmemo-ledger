// Small deterministic in-memory ZIP writer for the explicitly listed sources.
// UTF-8 names, fixed DOS timestamp, no extras or host file metadata. No ZIP64.
import {crc32,deflateRawSync,inflateRawSync} from 'node:zlib'
import assert from 'node:assert/strict'
const short=n=>{const b=Buffer.alloc(2);b.writeUInt16LE(n);return b}
const long=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b}
export function zip(items){
  const data=[],catalog=[]
  let offset=0
  const seen=new Set()
  for(const [name,value] of items){
    assert.match(name,/^(?:[A-Za-z0-9._\[\]-]+\/)*[A-Za-z0-9._\[\]-]+$/)
    assert.ok(!name.split('/').some(s=>s==='..'||s==='.')&&!seen.has(name.toLowerCase()))
    seen.add(name.toLowerCase())
    const raw=Buffer.from(value),filename=Buffer.from(name),packed=deflateRawSync(raw,{level:9})
    const header=Buffer.concat([short(20),short(0x800),short(8),short(0),short(33),long(crc32(raw)),
      long(packed.length),long(raw.length),short(filename.length),short(0)])
    const file=Buffer.concat([long(0x04034b50),header,filename,packed])
    data.push(file)
    catalog.push(Buffer.concat([long(0x02014b50),short(20),header,short(0),short(0),short(0),long(0),long(offset),filename]))
    offset+=file.length
  }
  const directory=Buffer.concat(catalog)
  const end=Buffer.concat([long(0x06054b50),short(0),short(0),short(catalog.length),short(catalog.length),
    long(directory.length),long(offset),short(0)])
  return Buffer.concat([...data,directory,end])
}

// Reader for the exact, bounded ZIP format above. Only used for local release checks.
// A caller must still match every entry to the reviewed source list before writing.
export function unpack(buf) {
  const out=new Map(),headers=[]
  const end=buf.length-22
  assert.ok(end>=0 && end<16*1024*1024)
  assert.equal(buf.readUInt32LE(end),0x06054b50)
  assert.equal(buf.readUInt16LE(end+20),0)
  const count=buf.readUInt16LE(end+10)
  let dir=buf.readUInt32LE(end+16),pos=0,total=0
  assert.equal(count,buf.readUInt16LE(end+8))
  assert.equal(dir+buf.readUInt32LE(end+12),end)
  assert.ok(count>0 && count<=256)
  for(let i=0;i<count;i++){
    assert.equal(buf.readUInt32LE(pos),0x04034b50)
    assert.equal(buf.readUInt16LE(pos+6),0x800)
    assert.equal(buf.readUInt16LE(pos+8),8)
    assert.equal(buf.readUInt16LE(pos+28),0)
    const size=buf.readUInt32LE(pos+22),packed=buf.readUInt32LE(pos+18)
    const start=pos+30+buf.readUInt16LE(pos+26)
    const name=buf.subarray(pos+30,start).toString('utf8')
    assert.ok(!out.has(name)&&start+packed<=dir)
    assert.ok(size<=2*1024*1024 && (total+=size)<=8*1024*1024)
    const data=inflateRawSync(buf.subarray(start,start+packed),{maxOutputLength:Math.max(size,1)})
    assert.equal(data.length,size)
    assert.equal(crc32(data),buf.readUInt32LE(pos+14))
    headers.push({pos,name})
    out.set(name,name.endsWith('.gif')?data:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data))
    pos=start+packed
  }
  assert.equal(pos,dir)
  for(const entry of headers){
    assert.equal(buf.readUInt32LE(dir),0x02014b50)
    assert.equal(buf.readUInt32LE(dir+42),entry.pos)
    assert.equal(buf.readUInt32LE(dir+30),0)
    assert.ok(buf.subarray(dir+6,dir+32).equals(buf.subarray(entry.pos+4,entry.pos+30)))
    const next=dir+46+buf.readUInt16LE(dir+28)
    assert.equal(buf.subarray(dir+46,next).toString('utf8'),entry.name)
    dir=next
  }
  assert.equal(dir,end)
  return out
}
