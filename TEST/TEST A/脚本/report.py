import json
from pathlib import Path
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle
from reportlab.lib.pagesizes import A4

base=Path('outputs/labmate-eval-20261207')
result=json.loads((base/'最终统计.json').read_text())
pdfmetrics.registerFont(UnicodeCIDFont('STSong-Light'))
styles=getSampleStyleSheet()
for name in ['Normal','Title','Heading2']:
    styles[name].fontName='STSong-Light'
styles['Normal'].fontSize=10
styles['Normal'].leading=16
styles['Title'].fontSize=18
styles['Heading2'].fontSize=12
styles['Heading2'].keepWithNext=True
story=[]
def p(text,style='Normal'):
    for source,target in [('Σ','Sigma'),('ᵀ','^T'),('→',' 到 '),('=U',' = U')]:
        text=text.replace(source,target)
    story.append(Paragraph(text,styles[style]))
    space=Spacer(1,6)
    if style=='Heading2': space.keepWithNext=True
    story.append(space)
p('LabMate 实验指导方案最终评测报告','Title')
p('2026 年 12 月 7 日。15 份正式实验，3 份试评。每份均通过 LabMate 生成初版并应用一次修订，合计 36 份方案。')
p('正式样本初版平均 97.18 分，修订后平均 99.63 分，平均增加 2.45 分。预计可执行的方案由 12/15 增至 14/15。3 份得分提高，12 份持平，中位变化为 0 分。')
p('测评方法','Heading2')
p('评分清单在正式生成前建立，正式样本共 123 项，试评共 25 项。0 分表示遗漏或错误，1 分表示需要补充，2 分表示达到参考要求。各实验按其适用项满分归一到 100 分，再对实验得分取平均。关键项全部达到 2 分、额外阻断性错误为 0 时，判为预计可执行。')
p('系统使用项目版本 57e7653、已配置的 deepseek-flash、原有初版生成与修订入口、空课程知识库选择以及独立测评数据库。修订反馈由 Codex 根据方案组织，每份一次。15 份正式样本含 2 份明确卡点反馈和 13 份无卡点细化。')
p('全部标注、反馈和评分由 Codex 单评审完成。本轮执行的是方案生成与修订，评分依据方案文本、原手册及课程基础。实际学生完成率、双评审一致性和跨次生成稳定性仍需单独测量。')
p('逐实验得分','Heading2')
table=[['编号','首次得分','修订得分','变化','首次通过','修订通过']]
for r in result['results']:
    if r['分组']=='formal':
        table.append([r['编号'],f'{r["v1"]:.2f}',f'{r["v2"]:.2f}',f'{r["变化"]:+.2f}','是' if r['v1通过'] else '否','是' if r['v2通过'] else '否'])
t=Table(table,colWidths=[57,70,70,60,70,70],repeatRows=1)
t.setStyle(TableStyle([('FONTNAME',(0,0),(-1,-1),'STSong-Light'),('FONTSIZE',(0,0),(-1,-1),9),('BACKGROUND',(0,0),(-1,0),colors.HexColor('#E6EFF3')),('TEXTCOLOR',(0,0),(-1,-1),colors.HexColor('#233B50')),('ALIGN',(1,1),(-1,-1),'RIGHT'),('BOTTOMPADDING',(0,0),(-1,-1),5),('TOPPADDING',(0,0),(-1,-1),5)]))
story.append(t)
story.append(Spacer(1,12))
p('改进与残留问题','Heading2')
p('ML06 从 75.00 提至 100.00 分。初版声明 A=UΣVᵀ，却给出 V→Σ→Uᵀ 的作用顺序。修订采用 Vᵀ→Σ→U，并增加与直接 Ax 的数值对照。')
p('ML11 从 88.89 提至 94.44 分。修订加入 retain_graph，解决重复反传图已释放的问题，但沿用实验一任务 1 的参数梯度后，未先清零便声称重复反传后约为两倍，该项仍需补充。')
p('ML12 从 93.75 提至 100.00 分。初版要求绘制梯度范数图，但未安排训练中的读取与记录。修订明确在 backward 后、step 前读取，并规定聚合与比较口径。该问题在最终评分时确认，修订输入按预先记录的无卡点细化处理。')
p('2 个明确卡点中，1 个达到完全修复标准，另 1 个部分改进。关键项满分后退步的案例为 0。3 份试评中，图像预处理实验从 94.44 提至 100.00 分，另两份维持 100 分。')
p('解释范围','Heading2')
p('12 个正式实验初版已满分，量表存在明显天花板效应，因此修订增加操作细节时可能仍显示持平。得分反映预先标注要求的覆盖与明确性。反馈内容和目标由同一评审组织，评分时也能识别版本，结果应按探索性文档评估解释。DL03 与 DL04 共用部分分类内容，15 份任务之间存在关联。')
p('完整逐项证据、原始两版方案、修订输入与请求状态保存在评分工作簿和测评记录 JSON 中。')
SimpleDocTemplate(str(base/'最终评测报告.pdf'),pagesize=A4,rightMargin=40,leftMargin=40,topMargin=36,bottomMargin=36).build(story)
