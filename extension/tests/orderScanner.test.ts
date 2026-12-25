// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { scanOrdersFromDocument } from '../src/content/orderScanner';

function makeDoc(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('orderScanner (DOM jsdom)', () => {
  it('extrait commandes, dates/montants préfixés, ignore print.html et résiste aux faux positifs CAPTCHA', () => {
    const doc = makeDoc(`
      <html><body>
        <script>window.__i18n = "Enter the characters you see / not a robot";</script>
        <div class="order-card">
          <div class="yohtmlc-order-date">Commande effectuée le 14 mars 2026</div>
          <div class="yohtmlc-order-total">TOTAL 129,90 €</div>
          <div class="yohtmlc-order-id"><span dir="ltr">402-1111111-1111111</span></div>
          <p>Livre : I Am Not a Robot</p>
          <a href="/documents/download/abc1/invoice.pdf">Facture 1</a>
          <a href="/gp/css/summary/print.html?orderID=402-1111111-1111111">Imprimer</a>
          <a href="https://evil.example/steal.pdf">Lien malveillant</a>
          <a href="javascript:alert(1)">Lien JS</a>
        </div>
        <div class="order-card">
          <div class="order-header">
            <div class="a-column"><span class="a-color-secondary value">2 février 2026</span></div>
            <div class="a-column"><span class="value">19,99 €</span></div>
          </div>
          <div class="yohtmlc-order-id"><span dir="ltr">402-2222222-2222222</span></div>
          <span>Commande numérique sans facture</span>
        </div>
      </body></html>
    `);

    const res = scanOrdersFromDocument(
      doc,
      'https://www.amazon.fr/your-orders/orders'
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.orders).toHaveLength(2);
    expect(res.orders[0]).toMatchObject({
      orderId: '402-1111111-1111111',
      dateIso: '2026-03-14',
      dateFr: '14/03/2026',
      annee: 2026,
      mois: '03',
      amount: 129.9,
      currency: 'EUR',
      invoiceUrl: 'https://www.amazon.fr/documents/download/abc1/invoice.pdf',
    });
    expect(res.orders[1].invoiceUrl).toBeNull();
  });

  it('gère les commandes multi-factures et devise USD par défaut sur amazon.com', () => {
    const doc = makeDoc(`
      <html><body>
        <div class="order-card">
          <div class="yohtmlc-order-date">Order placed 03/05/2026</div>
          <div class="yohtmlc-order-total">Total 89.50</div>
          <div class="yohtmlc-order-id"><span dir="ltr">113-9999999-8888888</span></div>
          <a href="/documents/download/inv-1/invoice.pdf">Invoice 1</a>
          <a href="/documents/download/inv-2/invoice.pdf">Invoice 2</a>
        </div>
      </body></html>
    `);

    const res = scanOrdersFromDocument(
      doc,
      'https://www.amazon.com/your-orders/orders'
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.orders).toHaveLength(2);
    expect(res.orders[0].dateIso).toBe('2026-03-05');
    expect(res.orders[0].amount).toBe(89.5);
    expect(res.orders[0].currency).toBe('USD');
    expect(res.orders[0].invoiceLabel).toBe('Facture 1/2');
    expect(res.orders[1].invoiceLabel).toBe('Facture 2/2');
  });

  it('détecte immédiatement un vrai CAPTCHA ou une page de reconnexion', () => {
    const captchaDoc = makeDoc(`
      <html><body>
        <form action="/errors/validateCaptcha">
          <input id="captchacharacters" />
          <p>Saisissez les caractères que vous voyez</p>
        </form>
      </body></html>
    `);
    const captchaRes = scanOrdersFromDocument(
      captchaDoc,
      'https://www.amazon.fr/your-orders/orders'
    );
    expect(captchaRes.ok).toBe(false);
    if (!captchaRes.ok) expect(captchaRes.reason).toBe('captcha_detected');

    const loginDoc = makeDoc(
      `<html><body><form name="signIn"><input id="ap_email"/></form></body></html>`
    );
    const loginRes = scanOrdersFromDocument(
      loginDoc,
      'https://www.amazon.fr/ap/signin'
    );
    expect(loginRes.ok).toBe(false);
    if (!loginRes.ok) expect(loginRes.reason).toBe('login_required');
  });

  it('extrait date et total sur le DOM Amazon.fr moderne sans classes .value ni .yohtmlc-order-total', () => {
    const doc = makeDoc(`
      <html><body>
        <div class="order-card js-order-card">
          <div class="a-box a-color-offset-background order-header">
            <div class="a-box-inner">
              <div class="a-fixed-right-grid">
                <div class="a-fixed-right-grid-col a-col-left">
                  <div class="a-row">
                    <div class="a-column a-span3">
                      <div class="a-row a-size-mini"><span>Commande effectuée le</span></div>
                      <div class="a-row a-size-base"><span>18 novembre 2026</span></div>
                    </div>
                    <div class="a-column a-span2">
                      <div class="a-row a-size-mini"><span>Total</span></div>
                      <div class="a-row a-size-base"><span>42,90 €</span></div>
                    </div>
                    <div class="a-column a-span7">
                      <div class="a-row a-size-mini"><span>Livraison à</span></div>
                      <div class="a-row a-size-base"><span>Jean Dupont</span></div>
                    </div>
                  </div>
                </div>
                <div class="a-fixed-right-grid-col a-col-right">
                  <div>N° de commande <span>404-9147513-6130758</span></div>
                  <a href="/gp/shared-cs/ajax/invoice/invoice.html?orderId=404-9147513-6130758">Facture</a>
                </div>
              </div>
            </div>
          </div>
          <div class="a-box delivery-box">
            <p>Article 1 : 12,00 €</p>
            <p>Article 2 : 30,90 €</p>
          </div>
        </div>
      </body></html>
    `);

    const res = scanOrdersFromDocument(
      doc,
      'https://www.amazon.fr/your-orders/orders'
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.orders).toHaveLength(1);
    expect(res.orders[0]).toMatchObject({
      orderId: '404-9147513-6130758',
      dateIso: '2026-11-18',
      dateFr: '18/11/2026',
      annee: 2026,
      mois: '11',
      amount: 42.9,
      currency: 'EUR',
      invoiceUrl:
        'https://www.amazon.fr/gp/shared-cs/ajax/invoice/invoice.html?orderId=404-9147513-6130758',
    });
  });

  it('gère les popovers AUI data-a-popover, les commandes digitales D01 et ne fusionne pas année et montant', () => {
    const doc = makeDoc(`
      <html><body>
        <div class="order-card">
          <div class="order-header">
            <div><span>Commande effectuée le</span><span>Total</span><span>Livraison à</span></div>
            <div><span>18 novembre 2026</span> <span>42,90 €</span></div>
            <div>N° de commande <span>D01-9147513-6130758</span></div>
            <span data-action="a-popover" data-a-popover='{"url":"/gp/shared-cs/ajax/invoice/invoice.html?orderId=D01-9147513-6130758"}'>
              <a href="javascript:void(0)">Facture</a>
            </span>
            <a href="/gp/help/customer/display.html?topic=invoice">Aide facture ignorée</a>
          </div>
        </div>
      </body></html>
    `);

    const res = scanOrdersFromDocument(
      doc,
      'https://www.amazon.fr/your-orders/orders'
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.orders).toHaveLength(1);
    expect(res.orders[0]).toMatchObject({
      orderId: 'D01-9147513-6130758',
      dateIso: '2026-11-18',
      amount: 42.9,
      currency: 'EUR',
      invoiceUrl:
        'https://www.amazon.fr/gp/shared-cs/ajax/invoice/invoice.html?orderId=D01-9147513-6130758',
    });
  });

  it('refuse un domaine non autorisé', () => {
    const doc = makeDoc('<html><body></body></html>');
    const res = scanOrdersFromDocument(doc, 'https://example.com/orders');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe('unsupported_domain');
  });
});
