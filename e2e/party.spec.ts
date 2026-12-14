/**
 * End-to-end: a host, a TV and phones go through a whole evening against the
 * real Worker and the production build: join once, play Fib Factory to the
 * end, then The Betting Game, without anyone rejoining or reconnecting.
 *
 * Each game's own rules are covered by its suite under games/. This checks
 * the party around them: the game's real screens run inside the shell, the
 * hand-off between games, late arrivals, and that the games' styles do not
 * leak into each other.
 */
import { devices, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const PHONE = devices['Pixel 7'];
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const problems: string[] = [];

interface Phone {
  name: string;
  ctx: BrowserContext;
  page: Page;
  sockets: number;
}

function watch(page: Page, who: string) {
  page.on('pageerror', (e) => problems.push(`${who}: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`${who}: ${m.text()}`);
  });
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function openPhone(browser: Browser, code: string, name: string): Promise<Phone> {
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  const phone: Phone = { name, ctx, page, sockets: 0 };
  watch(page, name);
  page.on('websocket', () => phone.sockets++);
  await page.goto(`/#/play/${code}`);
  await page.getByTestId('name-input').fill(name);
  return phone;
}

async function joinPhone(browser: Browser, code: string, name: string): Promise<Phone> {
  const phone = await openPhone(browser, code, name);
  await phone.page.getByTestId('join-submit').click();
  await expect(phone.page.getByTestId('lobby-wait')).toBeVisible();
  await expect(phone.page.getByTestId('me-name')).toHaveText(name);
  return phone;
}

async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Computed style of an element, to check one game's CSS has not bled into another's. */
function style(page: Page, selector: string, prop: string) {
  return page.locator(selector).first().evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);
}

test('one party plays Fib Factory and then The Betting Game', async ({ browser }) => {
  test.setTimeout(300_000);
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const host = await desk.newPage();
  watch(host, 'host');

  // ---- Start a party -------------------------------------------------------
  await host.goto('/');
  await shot(host, '01-home');
  await host.getByTestId('create-party').click();
  const code = (await host.getByTestId('room-code').textContent())!.trim();
  expect(code).toMatch(/^[A-Z]{4}$/);

  const [tv] = await Promise.all([desk.waitForEvent('page'), host.getByTestId('open-tv').click()]);
  watch(tv, 'tv');
  await tv.setViewportSize({ width: 1920, height: 1080 });
  await expect(tv.getByTestId('tv-room-code')).toHaveText(code);
  await expect(tv.locator('[data-qr-value]')).toHaveAttribute('data-qr-value', new RegExp(`#/play/${code}$`));

  // ---- Join once -----------------------------------------------------------
  const ada = await joinPhone(browser, code, 'Ada');
  const ben = await joinPhone(browser, code, 'Ben');

  // The picker shows what the party can play: Fib Factory needs three.
  await expect(host.getByTestId('pick-betting-game')).toBeEnabled();
  await expect(host.getByTestId('pick-fib-factory')).toBeDisabled();
  await expect(host.getByTestId('pick-fib-factory')).toContainText('Needs 1 more player');

  // Names are unique across the party.
  const dupe = await openPhone(browser, code, 'ADA');
  await dupe.page.getByTestId('join-submit').click();
  await expect(dupe.page.getByTestId('join-error')).toContainText('already taken');
  await dupe.ctx.close();

  const cy = await joinPhone(browser, code, 'Cy');
  const phones = [ada, ben, cy];
  await expect(tv.getByTestId('tv-player-count')).toHaveText('3');
  await expect(tv.getByTestId('tv-players')).toContainText('Cy');
  await expect(host.getByTestId('pick-fib-factory')).toBeEnabled();
  await shot(host, '02-host-lobby');
  await shot(tv, '03-tv-lobby');
  await shot(ada.page, '04-phone-lobby');
  await expectNoSidewaysScroll(ada.page);

  // ---- Fib Factory ---------------------------------------------------------
  await host.getByTestId('pick-fib-factory').click();
  // The game's own screens take over, already knowing who everyone is.
  await expect(tv.getByTestId('tv')).toHaveAttribute('data-phase', 'lobby');
  await expect(tv.getByTestId('tv-player-count')).toHaveText('3');
  for (const p of phones) await expect(p.page.getByTestId('my-name')).toHaveText(p.name);
  await shot(host, '05-fib-host-setup');
  await shot(tv, '06-fib-tv-setup');
  await shot(ada.page, '07-fib-phone-setup');

  await host.getByTestId('questions-5').click();
  await host.getByTestId('start-game').click();

  let di: Phone | null = null;
  for (let round = 1; round <= 5; round++) {
    await expect(tv.getByTestId('tv')).toHaveAttribute('data-phase', 'question');
    if (round === 1) await shot(tv, '08-fib-tv-question');
    await host.getByTestId('host-next').click(); // skip the intro
    await expect(tv.getByTestId('tv')).toHaveAttribute('data-phase', 'submission');

    if (round === 2) {
      // Someone arrives mid-game: they are in the party, but sit this game out.
      di = await openPhone(browser, code, 'Di');
      await di.page.getByTestId('join-submit').click();
      await expect(di.page.getByTestId('lobby-wait')).toHaveText("You're in for the next game");
      await shot(di.page, '09-late-arrival');
    }

    for (const p of phones) {
      await p.page.getByTestId('fib-input').fill(`zq ${p.name} ${round} wobble`);
      await p.page.getByTestId('fib-submit').click();
    }
    await expect(tv.getByTestId('tv')).toHaveAttribute('data-phase', 'voting');
    if (round === 1) {
      await shot(ada.page, '10-fib-phone-vote');
      await shot(tv, '11-fib-tv-vote');
      await expectNoSidewaysScroll(ada.page);
    }
    for (const p of phones) {
      await p.page.locator('[data-testid=ballot-option]:not([disabled])').first().click();
      await p.page.getByTestId('vote-submit').click();
    }
    await expect(tv.getByTestId('tv')).toHaveAttribute('data-phase', 'reveal');
    // Step through the reveal to the scoreboard, then on to the next question.
    await expect(async () => {
      if ((await tv.getByTestId('tv').getAttribute('data-phase')) === 'reveal') await host.getByTestId('host-next').click();
      await expect(tv.getByTestId('tv')).toHaveAttribute('data-phase', 'scoreboard', { timeout: 1000 });
    }).toPass();
    if (round === 1) await shot(tv, '12-fib-tv-scores');
    await host.getByTestId('host-next').click();
  }

  await expect(tv.getByTestId('tv')).toHaveAttribute('data-phase', 'gameOver');
  await expect(ada.page.getByTestId('final-rank')).toBeVisible();
  await shot(tv, '13-fib-tv-final');
  await shot(host, '14-fib-host-final');

  // ---- Hand-off ------------------------------------------------------------
  await expect(host.getByTestId('leave-game')).toHaveText('Pick another game');
  await host.getByTestId('leave-game').click();
  await expect(host.getByTestId('host-lobby')).toBeVisible();
  await expect(host.getByTestId('party-history').locator('li')).toHaveCount(1);
  await expect(host.getByTestId('party-history')).toContainText('Fib Factory');
  await expect(tv.getByTestId('tv-lobby')).toBeVisible();
  await expect(tv.getByTestId('party-history')).toContainText('Fib Factory');
  for (const p of phones) await expect(p.page.getByTestId('lobby-wait')).toHaveText("You're in!");
  await expect(di!.page.getByTestId('lobby-wait')).toHaveText("You're in!");
  await shot(host, '15-host-between-games');
  await shot(tv, '16-tv-between-games');

  // Fib Factory's TV scaling and styles are gone with the game.
  expect(await tv.evaluate(() => document.documentElement.classList.contains('tv-mode'))).toBe(false);

  // ---- The Betting Game, same people --------------------------------------
  const everyone = [...phones, di!];
  await host.getByTestId('pick-betting-game').click();
  await expect(tv.getByTestId('tv-app')).toHaveAttribute('data-phase', 'lobby');
  await expect(tv.getByTestId('tv-lobby-players')).toContainText('Di');
  for (const p of everyone) await expect(p.page.getByTestId('me-name')).toHaveText(p.name);
  await shot(host, '17-betting-host-setup');
  await shot(tv, '18-betting-tv-setup');
  await shot(ada.page, '19-betting-phone-setup');

  // Both games define a colour called "ink"; each must keep its own.
  expect(await style(host, '[data-game=betting-game] .ct-betting-body', 'background-color')).toBe('rgb(18, 12, 43)');

  await host.getByTestId('rounds-5').click();
  await host.getByTestId('host-primary').click(); // Start
  for (const p of everyone) await expect(p.page.getByTestId('me-chips')).toHaveText('1,000');

  for (let round = 1; round <= 5; round++) {
    await expect(host.getByTestId('host-app')).toHaveAttribute('data-phase', 'betting');
    await expect(host.getByTestId('host-app')).toHaveAttribute('data-round', String(round));
    if (round === 1) {
      await shot(tv, '20-betting-tv-question');
      await expectNoSidewaysScroll(ada.page);
    }
    for (const [i, p] of everyone.entries()) {
      await p.page.getByTestId(`option-${i}`).click();
      if (round === 1 && i === 0) await shot(p.page, '21-betting-phone-bet');
      await p.page.getByTestId('lock-bet').click();
    }
    // Everyone has locked in: wager reveal → answer reveal → leaderboard.
    for (const next of ['wagerReveal', 'answerReveal', 'scoreboard']) {
      await expect(host.getByTestId('host-app')).toHaveAttribute('data-phase', next);
      if (round === 1) await shot(tv, `22-betting-tv-${next}`);
      await host.getByTestId('host-primary').click();
    }
  }

  await expect(tv.getByTestId('tv-app')).toHaveAttribute('data-phase', 'gameOver');
  await expect(tv.getByTestId('tv-winners')).toBeVisible();
  await shot(tv, '23-betting-tv-final');

  await host.getByTestId('leave-game').click();
  const history = host.getByTestId('party-history').locator('li');
  await expect(history).toHaveCount(2);
  await expect(history.nth(0)).toContainText('The Betting Game');
  await expect(history.nth(1)).toContainText('Fib Factory');
  await expect(history.nth(0).getByTestId('history-winner').first()).toBeVisible();
  await shot(host, '24-host-after-two-games');
  await shot(tv, '25-tv-after-two-games');
  await shot(ada.page, '26-phone-after-two-games');

  // Nobody rejoined or reconnected all evening.
  for (const p of everyone) expect(p.sockets, `${p.name}'s sockets`).toBe(1);
  expect(problems).toEqual([]);

  await Promise.all(everyone.map((p) => p.ctx.close()));
  await desk.close();
});

test('a refresh mid-game restores the same place; strangers cannot host', async ({ browser }) => {
  const desk = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const host = await desk.newPage();
  await host.goto('/');
  await host.getByTestId('create-party').click();
  const code = (await host.getByTestId('room-code').textContent())!.trim();
  const phones = [await joinPhone(browser, code, 'Ana'), await joinPhone(browser, code, 'Bo')];

  await host.getByTestId('pick-betting-game').click();
  await host.getByTestId('host-primary').click();
  await expect(host.getByTestId('host-app')).toHaveAttribute('data-phase', 'betting');

  // A phone and the host both refresh mid-round.
  await phones[0]!.page.reload();
  await expect(phones[0]!.page.getByTestId('me-name')).toHaveText('Ana');
  await expect(phones[0]!.page.getByTestId('me-chips')).toHaveText('1,000');
  await host.reload();
  await expect(host.getByTestId('host-app')).toHaveAttribute('data-phase', 'betting');

  // Ending a game in play takes two presses, and leaves no result behind.
  await host.getByTestId('leave-game').click();
  await expect(host.getByTestId('leave-game')).toContainText('are you sure');
  await expect(host.getByTestId('host-app')).toBeVisible();
  await host.getByTestId('leave-game').click();
  await expect(host.getByTestId('host-lobby')).toBeVisible();
  await expect(host.getByTestId('party-history')).toHaveCount(0);
  await expect(phones[1]!.page.getByTestId('lobby-wait')).toHaveText("You're in!");

  // The host removes a player from the lobby.
  await host.getByRole('button', { name: 'Remove Bo' }).click();
  await expect(phones[1]!.page.getByTestId('name-input')).toBeVisible();
  await expect(host.getByTestId('player-count')).toHaveText('1');

  // Another browser cannot take over, and unknown rooms are reported nicely.
  const other = await browser.newContext();
  const stranger = await other.newPage();
  await stranger.goto(`/#/host/${code}`);
  await expect(stranger.getByText("This browser isn't the host")).toBeVisible();
  await stranger.goto('/');
  await stranger.getByTestId('join-code').fill('zzzz');
  await stranger.getByTestId('join-go').click();
  await expect(stranger.getByRole('alert')).toContainText('No party found');
  await stranger.goto('/#/play/ZZZZ');
  await expect(stranger.getByText('No party called ZZZZ')).toBeVisible();

  await other.close();
  await Promise.all(phones.map((p) => p.ctx.close()));
  await desk.close();
});
