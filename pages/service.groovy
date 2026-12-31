import com.xpn.xwiki.objects.BaseObject
import groovy.json.JsonOutput
import groovy.json.JsonSlurper
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import org.xwiki.security.authorization.Right

// The bridge between the dialog on a page and automatio.ai. It answers with JSON and never waits for the agent:
// `ask` starts a task, `check` looks once how far it is, `comment` puts the answer under the page.
// The last question of a person on a page is kept in the session of that person, so nobody else can read it.

SERVICE = 'https://automatio.ai/api/v1'
MAX_QUESTION = 4000
MAX_PAGE = 8000
MAX_ANSWER = 20000
KEEP = 'automatio.questions'

class Refused extends Exception {
  int status
  Refused(int status, String message) { super(message); this.status = status }
}

// ---- From the Markdown of the agent to XWiki syntax. Everything is escaped, so no text of the agent can become a macro, a link or a script.

String plain(text) { services.rendering.escape(text, org.xwiki.rendering.syntax.Syntax.XWIKI_2_1) }

String inline(String text) {
  def out = new StringBuilder()
  def at = 0
  def found = text =~ /`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)\)|\*\*(.+?)\*\*|(?<![\w*])\*([^*\s][^*]*?)\*(?![\w*])/
  while (found.find()) {
    out << plain(text.substring(at, found.start()))
    if (found.group(1)) out << '##' << plain(found.group(1)) << '##'
    else if (found.group(2)) out << '[[' << plain(found.group(2)) << '>>url:' << found.group(3).replaceAll(/[\[\]|>~{}"]/) { URLEncoder.encode(it, 'UTF-8') } << ']]'
    else if (found.group(4)) out << '**' << inline(found.group(4)) << '**'
    else out << '//' << inline(found.group(5)) << '//'
    at = found.end()
  }
  out << plain(text.substring(at))
  out.toString()
}

String toWiki(String markdown) {
  def out = []
  def code = null
  def lists = []
  def lines = markdown.replace('\r', '').split('\n', -1) as List
  def cells = { line -> line.trim().replaceAll(/^\||\|$/, '').split(/(?<!\\)\|/, -1).collect { it.trim().replace('\\|', '|') } }
  lines.eachWithIndex { line, i ->
    def next = i + 1 < lines.size() ? lines[i + 1] : ''
    def m
    if (code == null && line.trim() && !(line =~ /^\s*([-*+]|\d+[.)])\s/)) lists = []
    if (code != null) {
      if (line =~ /^\s*```/) {
        def text = code.join('\n')
        out << (text.contains('}}}') ? code.collect { plain(it) }.join('\n') : '{{{' + text + '}}}')
        code = null
      } else code << line
    } else if (line =~ /^\s*```/) { out << ''; code = [] }
    else if ((m = line =~ /^(#{1,6})\s+(.*?)\s*#*$/)) { def bars = '=' * m[0][1].size(); out << '' << bars + ' ' + inline(m[0][2]) + ' ' + bars << '' }
    else if (line =~ /^\s*([-*_])(\s*\1){2,}\s*$/) out << '' << '----' << ''
    else if ((m = line =~ /^(\s*)([-*+]|\d+[.)])\s+(.*)$/)) {
      // A list in a list carries the marks of all lists above it: 1. and then 1*.
      def deep = m[0][1].replace('\t', '    ').size()
      while (lists && lists[-1][0] >= deep) lists.removeLast()
      lists << [deep, m[0][2] ==~ /\d.*/ ? '1' : '*']
      def marks = lists.collect { it[1] }.join('')
      out << marks + (marks.contains('1') ? '. ' : ' ') + inline(m[0][3])
      return
    }
    else if (line =~ /^\s*\|.*\|\s*$/) {
      if (!(line =~ /^[\s|:-]+$/)) out << cells(line).collect { (next =~ /^\s*\|[\s|:-]+\|\s*$/ ? '|=' : '|') + inline(it) }.join('')
    }
    else if ((m = line =~ /^\s*>\s?(.*)$/)) out << '> ' + inline(m[0][1])
    else out << inline(line.trim())
  }
  if (code) out.addAll(code.collect { plain(it) })
  out.join('\n').replaceAll(/\n{3,}/, '\n\n').trim()
}

// ---- The service

def call(String method, String path, Map body) {
  def config = xcontext.context.getWiki().getDocument(services.model.resolveDocument('Automatio.Configuration'), xcontext.context)
  def key = config.getXObject(services.model.resolveDocument('Automatio.ConfigurationClass'))?.getStringValue('apiKey')?.trim()
  if (!key) throw new Refused(409, 'The API key is missing. An administrator adds it in Administration, Other, Automatio.')
  def ask = HttpRequest.newBuilder(URI.create(SERVICE + path)).timeout(Duration.ofSeconds(30))
    .header('Authorization', 'Bearer ' + key).header('Content-Type', 'application/json').header('User-Agent', 'automatio-xwiki')
    .method(method, body ? HttpRequest.BodyPublishers.ofString(JsonOutput.toJson(body)) : HttpRequest.BodyPublishers.noBody()).build()
  def reply
  try {
    reply = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build().send(ask, HttpResponse.BodyHandlers.ofString())
  } catch (IOException | IllegalArgumentException error) {
    throw new Refused(502, 'automatio.ai did not answer. Try again.')
  }
  def data = [:]
  try { data = new JsonSlurper().parseText(reply.body()) } catch (Exception error) { }
  if (!(data instanceof Map)) data = [:]
  if (reply.statusCode() >= 300) {
    def why = data.error instanceof String ? data.error : 'automatio.ai answered ' + reply.statusCode() + '.'
    def what = data.remedy instanceof Map && data.remedy.action instanceof String ? ' ' + data.remedy.action : ''
    throw new Refused(reply.statusCode() in 400..499 && reply.statusCode() != 429 ? 422 : 502, why + what)
  }
  data
}

Map view(Map entry) {
  if (!entry) return [state: 'none']
  def shown = [state: entry.state, question: entry.question, problem: entry.problem, note: entry.note]
  if (entry.answer) shown.html = services.rendering.render(services.rendering.parse(toWiki(entry.answer), 'xwiki/2.1'), 'html/5.0')
  shown
}

void look(Map entry) {
  def task = call('GET', '/agent/' + URLEncoder.encode(entry.job, 'UTF-8'), null)
  if (task.status == 'running') return
  if (task.status == 'awaiting_input') entry.putAll([state: 'failed', problem: 'The agent has a question back. The owner of the API key can answer it in the chats at automatio.ai. Or ask again and say more.'])
  else if (task.status != 'completed') entry.putAll([state: 'failed', problem: task.error ? task.error.toString().take(500) : 'The task was stopped.'])
  else if (task.resultWithheld) entry.putAll([state: 'failed', problem: 'The answer uses private data of the owner of the API key. The owner can read it in the chats at automatio.ai.'])
  else entry.putAll([state: 'completed', answer: (task.result ?: 'The agent gave no answer.').toString().take(MAX_ANSWER), note: task.stoppedEarly ? 'The agent stopped before it was finished.' : null])
}

Map work() {
  def user = xcontext.userReference
  if (request.method != 'POST') throw new Refused(405, 'Only the dialog on a page uses this address.')
  if (!user) throw new Refused(401, 'Log in first.')
  if (!services.csrf.isTokenValid(request.getParameter('form_token'))) throw new Refused(403, 'This page was open for too long. Load it again.')
  def page = services.model.resolveDocument(request.getParameter('page') ?: '')
  // A question costs credits of the wiki's owner, so reading a page is not enough
  if (![Right.VIEW, Right.COMMENT].every { services.security.authorization.hasAccess(it, user, page) }) throw new Refused(403, 'You need the right to comment on this page.')
  def core = xcontext.context
  def document = core.getWiki().getDocument(page, core)
  if (document.isNew()) throw new Refused(404, 'Save the page first.')

  def session = request.getHttpServletRequest().getSession(true)
  def name = services.model.serialize(page, 'default')
  Map all = session.getAttribute(KEEP) ?: [:]
  Map entry = all[name]
  def keep = { all[name] = entry; session.setAttribute(KEEP, all) }

  switch (request.getParameter('action')) {
    case 'ask':
      def question = (request.getParameter('question') ?: '').trim()
      if (!question) throw new Refused(400, 'Type a question first.')
      if (question.size() > MAX_QUESTION) throw new Refused(400, 'A question can have ' + MAX_QUESTION + ' characters.')
      def goal = question
      if (request.getParameter('withPage') == 'true') {
        def shown = document.getTranslatedDocument(core)
        goal += '\n\nMy question is about this page of our wiki:\n\n' + shown.getRenderedTitle(org.xwiki.rendering.syntax.Syntax.PLAIN_1_0, core) + '\n\n' + shown.content.take(MAX_PAGE)
      }
      def started = call('POST', '/agent', [goal: goal, idempotencyKey: 'xwiki-' + UUID.randomUUID()])
      if (!started.jobId) throw new Refused(502, 'automatio.ai did not start the task. Try again.')
      entry = [state: 'running', question: question, job: started.jobId.toString()]
      keep()
      return view(entry)
    case 'check':
      if (entry?.state == 'running') { look(entry); keep() }
      return view(entry)
    case 'comment':
      if (!entry?.answer) throw new Refused(409, 'There is no answer to add.')
      document = document.clone()
      def comment = document.newXObject(services.model.resolveDocument('XWiki.XWikiComments'), core)
      comment.setLargeStringValue('author', services.model.serialize(user, 'default').replaceFirst(/^xwiki:/, ''))
      comment.setDateValue('date', new Date())
      comment.setLargeStringValue('comment', '**' + plain(entry.question.replaceAll(/\s+/, ' ')) + '**\n\n' + toWiki(entry.answer) + '\n\n//Answer of an AI agent (Automatio). It can be wrong.//')
      document.setAuthorReference(user)
      document.setContentDirty(false) // like every comment: the author of the text of the page stays the same
      core.getWiki().saveDocument(document, 'Answer of Automatio added as a comment', true, core)
      return [state: 'added']
  }
  throw new Refused(400, 'Unknown action.')
}

def status = 200
def answer
try { answer = work() } catch (Refused refused) { status = refused.status; answer = [error: refused.message] }
catch (Throwable error) {
  org.slf4j.LoggerFactory.getLogger('Automatio').error('The request failed', error)
  status = 500
  answer = [error: 'This did not work. The log of the wiki says why.']
}
response.setStatus(status)
response.setContentType('application/json;charset=UTF-8')
response.setHeader('Cache-Control', 'no-store')
response.writer.print(JsonOutput.toJson(answer.findAll { it.value != null }))
response.writer.flush()
xcontext.context.setFinished(true)
