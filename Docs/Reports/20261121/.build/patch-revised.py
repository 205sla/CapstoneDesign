from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
from lxml import etree as E
import copy,json,sys,re,hashlib
sys.stdout.reconfigure(encoding='utf-8')
root=Path(__file__).resolve().parents[4]
build=Path(__file__).parent
source=Path('C:/Users/kevin/OneDrive/문서/카카오톡 받은 파일/Capstone_Weekly_20261121_Revised/Capstone_Weekly_20261121_Revised.pptx')
ns={'a':'http://schemas.openxmlformats.org/drawingml/2006/main','p':'http://schemas.openxmlformats.org/presentationml/2006/main','r':'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}
pr='http://schemas.openxmlformats.org/package/2006/relationships'
def Q(n):return '{'+ns[n.split(':')[0]]+'}'+n.split(':')[1]
def elem(tag,**attr):return E.Element(Q(tag),**{k:str(v) for k,v in attr.items()})
def sub(parent,tag,**attr):return E.SubElement(parent,Q(tag),**{k:str(v) for k,v in attr.items()})
def tx(sp):return ''.join(sp.itertext()) if False else ''.join(sp.xpath('.//a:t/text()',namespaces=ns))
def box(sp,x,y,w,h):
 xf=sp.find('p:spPr/a:xfrm',ns)
 if xf is None:xf=sub(sp.find('p:spPr',ns),'a:xfrm')
 for tag,attrs in [('off',{'x':round(x*9525),'y':round(y*9525)}),('ext',{'cx':round(w*9525),'cy':round(h*9525)})]:
  ch=xf.find('a:'+tag,ns)
  if ch is None:ch=sub(xf,'a:'+tag)
  ch.attrib.update({k:str(v) for k,v in attrs.items()})
def settext(sp,value,size=None,color=None,bold=None):
 body=sp.find('p:txBody',ns);p=body.find('a:p',ns);style=p.find('.//a:rPr',ns)
 style=copy.deepcopy(style) if style is not None else elem('a:rPr')
 if size is not None:style.set('sz',str(round(size*75)))
 if bold is not None:style.set('b','1' if bold else '0')
 if color:
  for ch in list(style):
   if ch.tag in [Q('a:solidFill'),Q('a:noFill')]:style.remove(ch)
  sub(sub(style,'a:solidFill'),'a:srgbClr',val=color)
 for ch in list(body):
  if ch.tag==Q('a:p'):body.remove(ch)
 for line in value.split('\n'):
  p=sub(body,'a:p');r=sub(p,'a:r');r.append(copy.deepcopy(style));sub(r,'a:t').text=line
 body.find('a:bodyPr',ns).attrib.update({'lIns':'0','rIns':'0','tIns':'0','bIns':'0'})
def addtext(tree,text,x,y,w,h,size=24,color='24364B',bold=False):
 shapes=tree.find('p:cSld/p:spTree',ns);template=shapes.find('p:sp',ns);sp=copy.deepcopy(template)
 sp.find('p:nvSpPr/p:cNvPr',ns).attrib.update({'id':str(max(int(x) for x in tree.xpath('.//p:cNvPr/@id',namespaces=ns))+1),'name':'Evidence caption'})
 box(sp,x,y,w,h);settext(sp,text,size,color,bold);shapes.append(sp)
def addimage(data,tree,num,name,x,y,w,h):
 imgfile=root/'Docs/Reports/20261121/evidence-images'/f'{name}.png'
 media=f'ppt/media/evidence-{name}.png';data[media]=imgfile.read_bytes()
 relfile=f'ppt/slides/_rels/slide{num}.xml.rels';rels=E.fromstring(data[relfile]);rid='rIdEvidence'+str(len(rels)+1)
 E.SubElement(rels,'{'+pr+'}Relationship',Id=rid,Type=ns['r']+'/image',Target='../media/'+Path(media).name)
 data[relfile]=E.tostring(rels,xml_declaration=True,encoding='UTF-8',standalone=True)
 treebody=tree.find('p:cSld/p:spTree',ns);sp=elem('p:pic');nv=sub(sp,'p:nvPicPr')
 sub(nv,'p:cNvPr',id=max(int(x) for x in tree.xpath('.//p:cNvPr/@id',namespaces=ns))+1,name=name,descr='원본 소스·실제 저장 데이터의 로컬 브라우저 렌더 이미지. OS 화면 및 Unreal 신규 실행 촬영본 아님.')
 sub(sub(nv,'p:cNvPicPr'),'a:picLocks',noChangeAspect='1');sub(nv,'p:nvPr');fill=sub(sp,'p:blipFill');blip=sub(fill,'a:blip');blip.set(Q('r:embed'),rid);sub(sub(fill,'a:stretch'),'a:fillRect')
 prop=sub(sp,'p:spPr');xf=sub(prop,'a:xfrm');sub(xf,'a:off',x=round(x*9525),y=round(y*9525));sub(xf,'a:ext',cx=round(w*9525),cy=round(h*9525));sub(sub(prop,'a:prstGeom',prst='rect'),'a:avLst');treebody.append(sp)
def position(sp):
 xf=sp.find('p:spPr/a:xfrm',ns)
 return float(xf.find('a:off',ns).get('y'))/9525 if xf is not None else 0
def modify(data):
 # Source contains two layout references whose target parts are absent.
 # Remove only those dangling master entries; no slide uses these layouts.
 masterrel='ppt/slideMasters/_rels/slideMaster1.xml.rels'
 rel=E.fromstring(data[masterrel]);removed=[]
 for r in list(rel):
  target=r.get('Target','')
  if r.get('Type','').endswith('/slideLayout') and 'ppt/slideLayouts/'+Path(target).name not in data:
   removed.append(r.get('Id'));rel.remove(r)
 master='ppt/slideMasters/slideMaster1.xml';mt=E.fromstring(data[master])
 for r in mt.findall('p:sldLayoutIdLst/p:sldLayoutId',ns):
  if r.get(Q('r:id')) in removed:r.getparent().remove(r)
 data[masterrel]=E.tostring(rel,xml_declaration=True,encoding='UTF-8',standalone=True)
 data[master]=E.tostring(mt,xml_declaration=True,encoding='UTF-8',standalone=True)
 for num in range(1,13):
  f=f'ppt/slides/slide{num}.xml';tree=E.fromstring(data[f]);shapes=tree.find('p:cSld/p:spTree',ns)
  for sp in shapes.findall('p:sp',ns):
   if re.fullmatch(r'\d{2}',tx(sp)):settext(sp,str(num).zfill(2))
  if num==3:
   body=[sp for sp in shapes.findall('p:sp',ns) if 250<position(sp)<600]
   vals=['기존: 행동 에피소드 59개,\n경험 사건 22,037건 수집','문제: 앞 방에서 확인한 효과를\n다음 방에서는 모른다고 응답','개선: 질문에 맞는 과거 경험과\n관측한 변화를 함께 전달','목표: 경험에 근거한 설명과\n실행 가능한 역할 제안']
   for i,(sp,val) in enumerate(zip(body,vals)):box(sp,72,270+i*87,545,78);settext(sp,val,25)
   addimage(data,tree,num,'08-memory-fields',660,270,550,310)
   addtext(tree,'실제 기록: AI 주황 레버 조작 뒤\n다리 활성화 false → true',665,596,550,64,23,'087F8C',True)
  if num==4:
   for sp in shapes.findall('p:graphicFrame',ns):shapes.remove(sp)
   addimage(data,tree,num,'07-core-implementation',64,260,1152,352)
   addtext(tree,'상단: 사실·맥락·키워드·연결·버전 보관     하단: 유효한 기억 ID를 최대 3개 선택',66,628,1130,36,22,'087F8C',True)
  if num==7:
   for sp in list(shapes.findall('p:sp',ns)):
    if 250<position(sp)<600:shapes.remove(sp)
   addimage(data,tree,num,'05-observed-dialogue',100,250,1080,367)
   for sp in shapes.findall('p:sp',ns):
    if '2구역에서' in tx(sp):box(sp,66,630,1125,36);settext(sp,'주황 경험 experience:54의 검색·사용 기록. 대화 정책도 함께 바뀌어 기억 기능만의 효과는 미분리',18)
  if num in [3,4,7]:
   rels=E.fromstring(data[f'ppt/slides/_rels/slide{num}.xml.rels']);note_rel=next((r for r in rels if r.get('Type','').endswith('/notesSlide')),None)
   if note_rel is not None:
    note_path='ppt/notesSlides/'+Path(note_rel.get('Target')).name;nt=E.fromstring(data[note_path]);body=nt.find('.//p:sp/p:txBody',ns)
    if body is not None:
     p=sub(body,'a:p');r=sub(p,'a:r');sub(r,'a:t').text='근거 이미지: Docs/Reports/20261121/evidence-images. 실제 소스 또는 보존된 테스트 로그의 발췌를 로컬 브라우저로 렌더링했다. Computer Use node_repl 도구 부재로 OS 화면·Unreal 실행 화면을 새로 촬영하지 않았다. 3번 이미지의 effect.*는 실제 fact.effects[0]의 필드를 표시용으로 평탄화했다. 4번 코드는 agentic-puzzle-memory.mjs L62–66 / L131–132의 원문이다. 7번은 summary.json Stage_02 next 질문·응답·근거 ID 원문이다. 이미지 provenance.json 참조.'
     data[note_path]=E.tostring(nt,xml_declaration=True,encoding='UTF-8',standalone=True)
  data[f]=E.tostring(tree,xml_declaration=True,encoding='UTF-8',standalone=True)
 ct=E.fromstring(data['[Content_Types].xml']);ctns='http://schemas.openxmlformats.org/package/2006/content-types'
 if not any(x.get('Extension')=='png' for x in ct):E.SubElement(ct,'{'+ctns+'}Default',Extension='png',ContentType='image/png')
 data['[Content_Types].xml']=E.tostring(ct,xml_declaration=True,encoding='UTF-8',standalone=True)
with ZipFile(source) as z:data={i:z.read(i) for i in z.namelist()}
modify(data)
out=build/'revised-with-evidence-candidate.pptx'
with ZipFile(out,'w',ZIP_DEFLATED) as z:
 for name,blob in data.items():z.writestr(name,blob)
print(out)

# Drawing model for slide previews. Native PPTX parts above remain authoritative.
def color(parent,default='24364B'):
 if parent is None:return '#'+default
 f=parent.find('a:solidFill/a:srgbClr',ns)
 return '#'+(f.get('val') if f is not None else default)
def bounds(xf):
 o=xf.find('a:off',ns);s=xf.find('a:ext',ns)
 return {'left':int(o.get('x'))/9525,'top':int(o.get('y'))/9525,'width':int(s.get('cx'))/9525,'height':int(s.get('cy'))/9525}
def to_model(content):
 slides=[]
 for num in range(1,13):
  tree=E.fromstring(content[f'ppt/slides/slide{num}.xml']);model={'background':color(tree.find('p:cSld/p:bg/p:bgPr',ns),'F7F9FC'),'shapes':[],'tables':[],'images':[]}
  for sp in tree.findall('p:cSld/p:spTree/p:sp',ns):
   xf=sp.find('p:spPr/a:xfrm',ns)
   if xf is None:continue
   r=sp.find('.//a:rPr',ns)
   model['shapes'].append({'text':'\n'.join(''.join(p.xpath('.//a:t/text()',namespaces=ns)) for p in sp.findall('p:txBody/a:p',ns)),**bounds(xf),'size':int(r.get('sz','1800'))/75 if r is not None else 24,'bold':r is not None and r.get('b')=='1','color':color(r)})
  for gf in tree.findall('p:cSld/p:spTree/p:graphicFrame',ns):
   tbl=gf.find('.//a:tbl',ns)
   if tbl is None:continue
   xf=gf.find('p:xfrm',ns);position={}
   o=xf.find('a:off',ns);sz=xf.find('a:ext',ns);position={'left':int(o.get('x'))/9525,'top':int(o.get('y'))/9525,'width':int(sz.get('cx'))/9525,'height':int(sz.get('cy'))/9525}
   rows=[]
   for tr in tbl.findall('a:tr',ns):
    row=[]
    for tc in tr.findall('a:tc',ns):
     r=tc.find('.//a:rPr',ns);row.append({'text':'\n'.join(''.join(p.xpath('.//a:t/text()',namespaces=ns)) for p in tc.findall('a:txBody/a:p',ns)),'size':int(r.get('sz','1575'))/75 if r is not None else 21,'bold':r is not None and r.get('b')=='1','color':color(r),'fill':color(tc.find('a:tcPr',ns),'FFFFFF')})
    rows.append(row)
   model['tables'].append({**position,'widths':[int(x.get('w'))/9525 for x in tbl.findall('a:tblGrid/a:gridCol',ns)],'rows':rows})
  rel=E.fromstring(content[f'ppt/slides/_rels/slide{num}.xml.rels']);relmap={x.get('Id'):x.get('Target') for x in rel}
  for pic in tree.findall('p:cSld/p:spTree/p:pic',ns):
   target=relmap[pic.find('p:blipFill/a:blip',ns).get(Q('r:embed'))]
   if 'evidence-' in target:model['images'].append({'path':str(root/'Docs/Reports/20261121/evidence-images'/Path(target).name.replace('evidence-','')),**bounds(pic.find('p:spPr/a:xfrm',ns))})
  slides.append(model)
 return slides
with ZipFile(source) as z:source_data={i:z.read(i) for i in z.namelist()}
(build/'revised-preview-models.json').write_text(json.dumps({'before':to_model(source_data),'after':to_model(data)},ensure_ascii=False,indent=2),encoding='utf-8')
