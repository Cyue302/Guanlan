export async function unlockTestPage(page){
 if(!await page.locator('#account-username').isVisible())return;
 const name=process.env.GUANLAN_TEST_USERNAME,password=process.env.GUANLAN_TEST_PASSWORD;
 if(!name||!password)throw Error('Use a disposable profile and set GUANLAN_TEST_USERNAME / GUANLAN_TEST_PASSWORD');
 const create=process.env.GUANLAN_TEST_CREATE==='1';await page.selectOption('#account-mode',create?'register':'login');await page.fill('#account-username',name);await page.fill('#account-password',password);if(create)await page.fill('#account-confirmation',password);await page.locator('#account-gate button[type=submit]').click();
 if(create){await page.locator('#recovery-confirm').waitFor();await page.check('#recovery-confirm');await page.click('#continue-account');}
 await page.locator('#web-logout:not([hidden])').waitFor();
}
