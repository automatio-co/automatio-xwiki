"""Builds the XWiki package (a XAR) from pages/.   python3 build.py [--service URL]   (--service is for the test, with a stand-in)"""
import re, sys, zipfile
from pathlib import Path
from xml.sax.saxutils import escape

HERE = Path(__file__).parent
pom = (HERE / 'pom.xml').read_text()
VERSION = re.search(r'<version>(.*?)</version>', pom)[1]
ID = 'io.github.automatio-co:automatio-xwiki'
read = lambda name: (HERE / 'pages' / name).read_text()
tag = lambda name, value: f'<{name}>{escape(str(value))}</{name}>'

service = read('service.groovy')
if '--service' in sys.argv:
    assert "'https://automatio.ai/api/v1'" in service
    service = service.replace('https://automatio.ai/api/v1', sys.argv[sys.argv.index('--service') + 1])


def thing(page, kind, number=0, **values):
    return f'<object>{tag("name", page)}{tag("number", number)}{tag("className", kind)}' + ''.join(f'<property>{tag(k, v)}</property>' for k, v in values.items()) + '</object>'


def rights(page):
    return thing(page, 'XWiki.XWikiRights', allow=1, groups='XWiki.XWikiAdminGroup', levels='view,comment,edit,delete', users='')


CLASS = '''<class><name>Automatio.ConfigurationClass</name><customClass/><customMapping/><defaultViewSheet/><defaultEditSheet/><defaultWeb/><nameField/><validationScript/>
<apiKey><disabled>0</disabled><name>apiKey</name><number>1</number><prettyName>API key</prettyName><size>60</size><storageType>Clear</storageType><unmodifiable>0</unmodifiable>
<hint>Make one at automatio.ai/integrations. A key that may run agent tasks is enough. The tasks run in the account of the key and use its credits.</hint><classType>com.xpn.xwiki.objects.classes.PasswordClass</classType></apiKey></class>'''

# name, title, hidden, content, class, objects
PAGES = [
    ('WebHome', 'Ask Automatio', False, read('home.txt'), '', ''),
    ('Service', 'Automatio: service', True, '{{groovy}}\n' + service + '{{/groovy}}', '', ''),
    ('ConfigurationClass', 'Automatio: class of the settings', True, '', CLASS, ''),
    ('Configuration', 'Automatio: settings', True, '', '',
     rights('Automatio.Configuration')
     + thing('Automatio.Configuration', 'XWiki.ConfigurableClass', displayInSection='automatio', displayInCategory='other', heading='Automatio', scope='WIKI', configureGlobally=1,
             configurationClass='Automatio.ConfigurationClass', propertiesToShow='apiKey', sectionOrder=100, iconAttachment='', linkPrefix='', codeToExecute='')
     + thing('Automatio.Configuration', 'Automatio.ConfigurationClass', apiKey='')),
    ('Translations', 'Automatio: words', True, 'admin.automatio=Automatio\nadmin.automatio.description=The API key of the agent\nAutomatio.ConfigurationClass_apiKey=API key\nAutomatio.ConfigurationClass_apiKey.hint=Make one at automatio.ai/integrations. A key that may run agent tasks is enough. The tasks of this wiki run in the account of the key and use its credits.\n', '',
     thing('Automatio.Translations', 'XWiki.TranslationDocumentClass', scope='WIKI')),
    ('Ask', 'Automatio: entry in the menu', True, '', '',
     thing('Automatio.Ask', 'XWiki.UIExtensionClass', extensionPointId='org.xwiki.plaftorm.moreoptions', name='automatio.ask', content=read('menu.vm'), parameters='order=90000', scope='wiki', async_enabled=0, async_cached=0, async_context='')
     + thing('Automatio.Ask', 'XWiki.JavaScriptExtension', name='Ask Automatio', code=read('ask.js'), use='onDemand', parse=0, cache='long')
     + thing('Automatio.Ask', 'XWiki.StyleSheetExtension', name='Ask Automatio', code=read('ask.css'), use='onDemand', parse=0, cache='long', contentType='CSS')),
]


def page(name, title, hidden, content, kind, objects):
    fields = dict(web='Automatio', name=name, language='', defaultLanguage='en', translation=0, creator='xwiki:XWiki.Admin', parent='' if name == 'WebHome' else 'Automatio.WebHome',
                  author='xwiki:XWiki.Admin', contentAuthor='xwiki:XWiki.Admin', version='1.1', title=title, comment='', minorEdit='false', syntaxId='plain/1.0' if name == 'Translations' else 'xwiki/2.1', hidden=str(hidden).lower(), content=content)
    return f'<?xml version="1.1" encoding="UTF-8"?>\n<xwikidoc version="1.5" reference="Automatio.{name}" locale="">' + ''.join(tag(k, v) + '\n' for k, v in fields.items()) + kind + objects + '</xwikidoc>\n'


listing = f'''<?xml version="1.0" encoding="UTF-8"?>
<package><infos><name>Ask Automatio</name><description>{escape(re.search(r"<description>(.*?)</description>", pom, re.S)[1])}</description><licence>MIT</licence><author>Automatio</author>
<extensionId>{ID}</extensionId><version>{VERSION}</version><backupPack>false</backupPack><preserveVersion>false</preserveVersion></infos>
<files>{"".join(f'<file defaultAction="0" language="">Automatio.{one[0]}</file>' for one in PAGES)}</files></package>
'''
(HERE / 'dist').mkdir(exist_ok=True)
target = HERE / 'dist' / f'automatio-xwiki-{VERSION}.xar'
with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as xar:
    def put(name, text):
        xar.writestr(zipfile.ZipInfo(name, (2026, 12, 31, 0, 0, 0)), text, zipfile.ZIP_DEFLATED)
    put('package.xml', listing)
    for one in PAGES:
        put(f'Automatio/{one[0]}.xml', page(*one))
print(target)
