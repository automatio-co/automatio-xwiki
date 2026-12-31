# Ask Automatio, for XWiki

Ask an AI agent from a page of your [XWiki](https://www.xwiki.org) wiki, and put its answer under the page as a comment.

![The dialog on a page, with an answer](store/answer.png)

* **More Actions** (the three dots of a page), **Ask Automatio**. Type a question. The agent reads the web. With the box ticked it also gets the title and the text of the page.
* You can close the window while the agent works and open it again later.
* **Add as comment** puts the answer under the page in your name, with a line that says where it comes from.

Everybody who may comment on a page can ask. Nobody else sees a question and its answer until it is added as a comment.

## Install

1. In **Administration**, **Extensions** search for `Ask Automatio`, or use the id `io.github.automatio-co:automatio-xwiki` in the advanced search. Install it on the main wiki as an administrator with the programming right.
2. Make an account at [automatio.ai](https://automatio.ai). It is a paid service. A new account has free credits and needs no card.
3. Make an API key at [automatio.ai/integrations](https://automatio.ai/integrations?tab=api-keys). A key that may run agent tasks is enough.
4. Paste it in **Administration**, **Other**, **Automatio**.

Tested on XWiki 17.10 and 18.10.

## What leaves the wiki

The question, and the title and the source text of the page (its first 8,000 characters) when the box is ticked, go to automatio.ai over HTTPS with the key of the wiki. Attachments, comments, names of users and other pages are not sent. Nothing is sent before somebody presses **Ask**. The tasks run in the account the key belongs to, and the owner of that account can read them there. [Privacy](https://automatio.ai/privacy), [terms](https://automatio.ai/terms-of-service).

The key is stored in the page `Automatio.Configuration`, which only administrators can open.

## An answer cannot run code in your wiki

The agent reads pages that strangers wrote. So its answer is turned into plain wiki text with every special sign escaped: macros, scripts, HTML and links to wiki pages stay words. The test puts such an answer into a real wiki and looks at the result.

## Work on it

`pages/` holds the pages of the wiki, `python3 build.py` packs them into `dist/`. `.github/workflows/test.yml` starts a real XWiki, installs the package with the Extension Manager and works it in a browser.

MIT license. Help: support@automatio.ai
