/**
 * Canadian banks available through generic auto-connect.
 *
 * STATUS: BETA, UNTESTED. None of these has been tried against the real bank site.
 * Each one uses the generic auto-connect provider (providers/generic.mjs) until it
 * gets a tuned provider of its own (see docs/adding-a-bank.md). No bank-specific
 * selectors are guessed here — only the display name, where the sign-in window
 * opens, and the domains that count as "the bank's own site".
 *
 * loginUrl: the bank's own sign-in page where a public source confirms the exact
 * URL; otherwise the bank's own public site (the user clicks "Sign in" there). The
 * loginUrlSource note says which. Verified with web searches on 2026-12-08, without
 * opening any bank site.
 */
import { makeGenericProvider } from './generic.mjs'

export const BANKS = [
  {
    id: 'rbc',
    name: 'RBC Royal Bank',
    loginUrl: 'https://secure.royalbank.com/statics/login-service-ui/index#/full/signin?LANGUAGE=ENGLISH',
    hosts: ['royalbank.com', 'rbcroyalbank.com', 'rbc.com'],
    loginUrlSource: 'Sign-in page, listed as "RBC Royal Bank – Secure Sign In" in RBC\'s own help search results.',
  },
  {
    id: 'td',
    name: 'TD Canada Trust',
    loginUrl: 'https://easyweb.td.com/',
    hosts: ['td.com'],
    loginUrlSource: 'EasyWeb sign-in host (easyweb.td.com), named in TD\'s EasyWeb help pages.',
  },
  {
    id: 'desjardins',
    name: 'Desjardins',
    loginUrl: 'https://accweb.mouv.desjardins.com/',
    hosts: ['desjardins.com'],
    loginUrlSource: 'AccèsD web host (accweb.mouv.desjardins.com). Root of the host; it should lead to the AccèsD sign-in.',
  },
  {
    id: 'bmo',
    name: 'BMO',
    loginUrl: 'https://www1.bmo.com/banking/digital/login?lang=en',
    hosts: ['bmo.com'],
    loginUrlSource: 'Sign-in page ("Sign in - BMO", card number or Login ID + password), confirmed by a public urlscan.io capture.',
  },
  {
    id: 'scotiabank',
    name: 'Scotiabank',
    loginUrl: 'https://auth.scotiaonline.scotiabank.com/',
    hosts: ['scotiabank.com'],
    loginUrlSource: 'Scotia OnLine sign-in host; its home page title is "Sign in | Scotiabank" (public DNS/HTTP lookup).',
  },
  {
    id: 'cibc',
    name: 'CIBC',
    loginUrl: 'https://www.cibconline.cibc.com/',
    hosts: ['cibc.com'],
    loginUrlSource: 'CIBC Online Banking host; search results list "Sign On | CIBC Online Banking" under www.cibconline.cibc.com/ebm-resources/online-banking.',
  },
  {
    id: 'nbc',
    name: 'National Bank',
    loginUrl: 'https://www.nbc.ca/personal/accounts/services/online.html',
    hosts: ['nbc.ca', 'bnc.ca'],
    loginUrlSource: 'National Bank\'s public "My online bank" page (no exact sign-in URL was confirmed) — click Log in there.',
  },
  {
    id: 'tangerine',
    name: 'Tangerine',
    loginUrl: 'https://www.tangerine.ca/',
    hosts: ['tangerine.ca'],
    loginUrlSource: 'Tangerine\'s own site; its FAQ says to select "Log In" there. (secure-tangerine.ca, which shows up in searches, is NOT Tangerine and is not used.)',
  },
  {
    id: 'simplii',
    name: 'Simplii Financial',
    loginUrl: 'https://online.simplii.com/',
    hosts: ['simplii.com'],
    loginUrlSource: 'Online banking host, listed in search results as "Sign in | Simplii Online Banking".',
  },
  {
    id: 'eqbank',
    name: 'EQ Bank',
    loginUrl: 'https://secure.eqbank.ca/',
    hosts: ['eqbank.ca'],
    loginUrlSource: 'EQ Bank\'s secure banking host (secure.eqbank.ca), as referenced by EQ Bank\'s own scam-awareness page ("secure desktop site").',
  },
  {
    id: 'wealthsimple',
    name: 'Wealthsimple',
    loginUrl: 'https://my.wealthsimple.com/app/login',
    hosts: ['wealthsimple.com'],
    loginUrlSource: 'Log-in page ("Welcome back"), my.wealthsimple.com/app/login, per search results and Wealthsimple\'s help centre.',
  },
]

/** One generic auto-connect provider per bank. All BETA, UNTESTED. */
export const BANK_PROVIDERS = BANKS.map((b) => makeGenericProvider({ ...b, beta: true }))
