require(['jquery', 'bootstrap'], function ($) {
  'use strict';
  var LOOK_AGAIN_MS = 4000;
  var dialog;

  function open(link) {
    if (!dialog) dialog = build(link);
    dialog.modal('show');
  }

  function build(link) {
    var service = link.data('service');
    var state = 'none';
    var timer;
    var turn = 0; // goes up with every question, so that a late reply to an older look changes nothing
    var root = $('<div class="modal fade automatio" tabindex="-1" role="dialog" aria-labelledby="automatio-title"><div class="modal-dialog modal-lg" role="document"><form class="modal-content">' +
      '<div class="modal-header"><button type="button" class="close" data-dismiss="modal" aria-label="Close">&times;</button><h2 class="modal-title h4" id="automatio-title">Ask Automatio</h2></div>' +
      '<div class="modal-body">' +
      '<label for="automatio-question">Your question or task</label>' +
      '<textarea id="automatio-question" class="form-control" rows="3" maxlength="4000" required placeholder="Which of the versions on this page are still supported by their makers?"></textarea>' +
      '<div class="checkbox"><label><input type="checkbox" class="automatio-page" checked> Send the title and the text of this page too</label></div>' +
      '<p class="text-muted small">An AI agent of <a href="https://automatio.ai" target="_blank" rel="noopener">automatio.ai</a> reads the web and answers, often after a few minutes. You can close this window and come back. It can be wrong: check what matters.</p>' +
      '<div class="automatio-status" role="status" aria-live="polite"></div><div class="automatio-answer"></div></div>' +
      '<div class="modal-footer"><button type="button" class="btn btn-default automatio-add">Add as comment</button> <button type="submit" class="btn btn-primary automatio-ask">Ask</button></div>' +
      '</form></div></div>').appendTo(document.body);
    var part = function (name) { return root.find('.automatio-' + name); };

    function send(action, more) {
      return $.ajax({
        method: 'POST', url: service, dataType: 'json',
        data: $.extend({ action: action, page: XWiki.Model.serialize(XWiki.currentDocument.documentReference), form_token: $('html').data('xwiki-form-token') }, more)
      });
    }
    function say(text, kind) {
      part('status').empty();
      if (text) $('<div class="box">').addClass(kind || 'infomessage').text(text).appendTo(part('status'));
    }
    function show(entry) {
      clearTimeout(timer);
      state = entry.state;
      if (entry.question && !root.find('textarea').val()) root.find('textarea').val(entry.question);
      part('ask').prop('disabled', state === 'running');
      part('add').toggle(state === 'completed').prop('disabled', false).text('Add as comment');
      // The server made this HTML from escaped text
      part('answer').html(state === 'completed' ? entry.html : '');
      part('answer').find('a').attr({ target: '_blank', rel: 'noopener nofollow' });
      part('answer').find('table').addClass('table table-bordered');
      if (state === 'running') { say('The agent is working.'); timer = setTimeout(look, LOOK_AGAIN_MS); }
      else if (state === 'failed') say(entry.problem, 'errormessage');
      else say(entry.note, 'warningmessage');
    }
    function fail(reply, then) {
      var body = reply.responseJSON;
      say(body && body.error ? body.error : 'The wiki did not answer. Try again.', 'errormessage');
      if (then) then(reply.status);
    }
    function look() {
      var mine = turn;
      send('check').done(function (entry) { if (mine === turn) show(entry); }).fail(function (reply) {
        if (mine === turn) fail(reply, function (status) {
          // One lost reply is no reason to give up
          if (status === 502 || !status) timer = setTimeout(look, LOOK_AGAIN_MS * 2);
          else part('ask').prop('disabled', false);
        });
      });
    }

    root.find('form').on('submit', function (event) {
      event.preventDefault();
      turn++;
      clearTimeout(timer);
      part('ask').prop('disabled', true);
      part('add').hide();
      part('answer').empty();
      say('Sending your question.');
      send('ask', { question: root.find('textarea').val(), withPage: part('page').prop('checked') }).done(show).fail(function (reply) {
        fail(reply);
        part('ask').prop('disabled', false);
      });
    });
    part('add').on('click', function () {
      var button = $(this).prop('disabled', true);
      send('comment').done(function () {
        button.text('Added');
        say('The answer is a comment under this page now. Load the page again to see it.', 'successmessage');
      }).fail(function (reply) { fail(reply); button.prop('disabled', false); });
    });
    root.on('shown.bs.modal', function () { root.find('textarea').trigger('focus'); });
    part('add').hide();
    look();
    return root;
  }

  $(document).on('click', '#automatio-open', function (event) {
    event.preventDefault();
    open($(this));
  });
});
