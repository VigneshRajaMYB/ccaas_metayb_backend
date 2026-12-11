const EMAIL_SELECTORS = [
  'input[type="email"]',
  'input[autocomplete="username"]',
  'input[name*="email" i]',
  'input[id*="email" i]',
  'input[placeholder*="email" i]',
  'input[name*="user" i]',
  'input[id*="user" i]',
  'input[placeholder*="user" i]',
  'input[type="text"]',
];

const SUBMIT_SELECTORS = [
  'form button[type="submit"]',
  'button[type="submit"]',
  'input[type="submit"]',
  'button:has-text("Sign in")',
  'button:has-text("Log in")',
  'button:has-text("Login")',
  'button:has-text("Next")',
  'button:has-text("Continue")',
];

const LOGIN_LINK_PATTERN = /^(sign\s*in|log\s*in|login|member\s*login)$/i;

async function findFirstVisible(page, selectors) {
  for (const selector of selectors) {
    const locator = page.locator(selector).filter({ visible: true }).first();
    if ((await locator.count().catch(() => 0)) > 0) {
      return locator;
    }
  }
  return null;
}

async function submitForm(page, fallbackInput) {
  const submitButton = await findFirstVisible(page, SUBMIT_SELECTORS);
  if (submitButton) {
    await submitButton.click({ timeout: 3000 }).catch(() => {});
  } else if (fallbackInput) {
    await fallbackInput.press('Enter').catch(() => {});
  }
}

async function waitForAuthTransition(page, previousUrl, passwordInput) {
  await Promise.race([
    page.waitForURL((url) => url.href !== previousUrl, { timeout: 6000 }).catch(() => {}),
    passwordInput.waitFor({ state: 'hidden', timeout: 6000 }).catch(() => {}),
  ]);
  await page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {});
}

/**
 * Authenticate a hidden Playwright page using stored test credentials.
 * Never logs or returns `email` or `password`.
 */
export async function attemptDemoLogin(
  page,
  { loginUrl, websiteUrl, email, password, guard, logger },
) {
  if (!email || !password) {
    return { ok: false, authenticated: false, error: 'Missing demo test credentials.' };
  }

  const targetRaw = loginUrl || websiteUrl;
  const targetUrl = guard.resolve(targetRaw);
  if (!targetUrl) {
    return { ok: false, authenticated: false, error: 'Demo login URL is outside the allowed site.' };
  }

  try {
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 });
    await page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {});

    let passwordInput = await findFirstVisible(page, ['input[type="password"]']);
    let emailInput = await findFirstVisible(page, EMAIL_SELECTORS);

    // If the landing page has no login inputs yet, follow a visible Sign in / Log in link.
    if (!passwordInput && !emailInput) {
      const loginTrigger = page
        .locator('a, button')
        .filter({ hasText: LOGIN_LINK_PATTERN })
        .filter({ visible: true })
        .first();
      if ((await loginTrigger.count().catch(() => 0)) > 0) {
        await loginTrigger.click({ timeout: 3000 }).catch(() => {});
        await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
        await page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => {});
        passwordInput = await findFirstVisible(page, ['input[type="password"]']);
        emailInput = await findFirstVisible(page, EMAIL_SELECTORS);
      }
    }

    if (emailInput) {
      await emailInput.fill(email);
    }

    // Two-step login flows render the password field only after submitting the email.
    if (!passwordInput && emailInput) {
      await submitForm(page, emailInput);
      const pwLocator = page.locator('input[type="password"]').filter({ visible: true }).first();
      await pwLocator.waitFor({ state: 'visible', timeout: 4000 }).catch(() => {});
      passwordInput = await findFirstVisible(page, ['input[type="password"]']);
    }

    if (!passwordInput) {
      return {
        ok: false,
        authenticated: false,
        error: 'No login password field was found on the demo URL.',
      };
    }

    const beforeSubmitUrl = page.url();
    await passwordInput.fill(password);
    await submitForm(page, passwordInput);
    await waitForAuthTransition(page, beforeSubmitUrl, passwordInput);

    const passwordStillVisible = (await page.locator('input[type="password"]').filter({ visible: true }).count().catch(() => 0)) > 0;
    if (passwordStillVisible && page.url() === beforeSubmitUrl) {
      return {
        ok: false,
        authenticated: false,
        error: 'Login did not complete; the sign-in form stayed on screen.',
      };
    }

    logger?.info({ url: page.url() }, 'Demo browser authenticated cleanly while hidden');
    return { ok: true, authenticated: true, url: page.url() };
  } catch (error) {
    logger?.warn({ err: error }, 'Demo browser authentication failed');
    return {
      ok: false,
      authenticated: false,
      error: 'Automatic demo login encountered an error.',
    };
  }
}
