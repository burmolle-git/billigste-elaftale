# Laver opdigtede testfiler i /tmp/fix. Ingen rigtige navne, målere eller regninger. Kræver openpyxl og reportlab.
import os; os.makedirs("/tmp/fix", exist_ok=True)
import openpyxl, math, random, datetime as d
from zoneinfo import ZoneInfo
from reportlab.pdfgen import canvas
random.seed(4); F='/tmp/fix/'; tz=ZoneInfo('Europe/Copenhagen'); U=d.timezone.utc
def raekker(mp,kode,art,fra,til,fn):
    t=d.datetime(*fra,tzinfo=tz).astimezone(U); s=d.datetime(*til,tzinfo=tz).astimezone(U); ud=[]
    while t<s:
        a=t.astimezone(tz); b=(t+d.timedelta(hours=1)).astimezone(tz)
        ud.append([mp,a.strftime('%d-%m-%Y %H:%M:%S'),b.strftime('%d-%m-%Y %H:%M:%S'),fn(a),'kWh','Målt','Tidsserie',art,kode]); t+=d.timedelta(hours=1)
    return ud
H=['MålepunktsID','Fra_dato','Til_dato','Mængde','Måleenhed','Kvalitet','Type','Målepunktstype','Målepunktstype_kode']
koeb=lambda a: round((.35+.3*(a.hour>=17 and a.hour<=20)+.5*(a.month in(12,1,2,3)))*random.uniform(.7,1.3),3)
sol=lambda a: round(max(0,math.sin((a.hour-6)/12*math.pi))*(1.5 if 4<=a.month<=9 else .3),3) if 6<=a.hour<=18 else 0
def gem(navn,rk):
    wb=openpyxl.Workbook(); w=wb.active; w.append(H)
    for r in rk: w.append(r)
    wb.save(F+navn)
K=raekker('571313100000001234','E17','Forbrugsmålepunkt',(2025,12,1),(2026,12,1),koeb)
P=raekker('571313100000005678','E18','Produktionsmålepunkt',(2025,12,1),(2026,12,1),sol)
T=raekker('571313100000009999','D06','Leveret til net',(2025,12,1),(2025,12,5),sol)
gem('Meterdata.xlsx',K+P+T); import time; time.sleep(2.1); gem('Meterdata (1).xlsx',K+P+T)   # hentet to gange: samme data, andre bytes
gem('Kun_koeb.xlsx',K); n=len(K)//2; gem('Foerste_halvaar.xlsx',K[:n+200]); gem('Andet_halvaar.xlsx',K[n:])
sm=lambda m:sum(r[3] for r in K if r[1][3:5]==m and r[1][6:10]=='2026')
def pdf(navn,l):
    c=canvas.Canvas(F+navn); y=800
    for x in l: c.drawString(50,y,x); y-=18
    c.save()
dk=lambda x:f'{x:,.2f}'.replace(',','_').replace('.',',').replace('_','.')
for navn,m,sidste,tot in (('Regning_oktober.pdf','10',31,612.40),('Regning_november.pdf','11',30,655.10)):
    pdf(navn,['Gasel A/S','El til børspris + 6 øre/kWh',f'Periode 01-{m}-2026 - {sidste}-{m}-2026',f'Forbrug i alt {dk(sm(m))} kWh',f'Strøm {dk(sm(m))} kWh',f'I alt inkl. moms {dk(tot)} kr.','Net abo C 40,00 kr.','TSO abonnement 5,53 kr.'])
c=canvas.Canvas(F+'Scannet.pdf'); c.rect(50,50,200,200); c.save()
open(F+'Noter.docx','w').write('x')
