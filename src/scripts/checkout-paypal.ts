export interface PayPalConfig {
  client_id?: string;
  environment?: string;
  currency?: string;
  country?: string;
  display_name?: string;
  order_id?: string;
  methods: Record<string, { title: string; description: string; intent: string }>;
}

// PayPal 和钱包 SDK 在运行时提供各自的对象。
type SdkObject = Record<string, any>;
const sdkRequests = new Map<string, Promise<SdkObject>>();

function loadScript(src: string, attributes: Record<string, string> = {}) {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = setTimeout(() => {
      script.remove();
      reject(new Error('Payment services took too long to respond. Please try again.'));
    }, 20000);
    script.src = src;
    Object.entries(attributes).forEach(([key, value]) => script.setAttribute(key, value));
    script.onload = () => { clearTimeout(timeout); resolve(); };
    script.onerror = () => { clearTimeout(timeout); script.remove(); reject(new Error('Could not load payment services. Please try again.')); };
    document.head.append(script);
  });
}

async function loadSdk(config: PayPalConfig, intent: string) {
  const namespace = `wokieePayPal_${intent}`;
  const params = new URLSearchParams({
    'client-id': config.client_id!,
    currency: config.currency || 'USD',
    intent,
    components: 'buttons,card-fields,googlepay,applepay',
    commit: 'true',
  });
  const src = `https://www.paypal.com/sdk/js?${params}`;
  if (!sdkRequests.has(src)) {
    sdkRequests.set(src, loadScript(src, {
      'data-namespace': namespace,
      'data-partner-attribution-id': 'PaymentPlugins_PCP',
      'data-page-type': 'checkout',
    }).then(() => (window as unknown as SdkObject)[namespace]).catch((error) => {
      sdkRequests.delete(src);
      throw error;
    }));
  }
  return sdkRequests.get(src)!;
}

export async function preparePayPal(config: PayPalConfig) {
  const available = new Set<string>();
  const sdks = new Map<string, SdkObject>();
  let google: SdkObject | undefined;
  let googleClient: SdkObject | undefined;
  let googleConfig: SdkObject | undefined;
  let apple: SdkObject | undefined;
  let appleConfig: SdkObject | undefined;
  const runtime = window as unknown as SdkObject;
  if (!config.client_id) return { available, mount: async () => {} };

  await Promise.all(Object.entries(config.methods).map(async ([method, options]) => {
    try {
      const sdk = await loadSdk(config, options.intent || 'capture');
      sdks.set(method, sdk);
      if (method === 'ppcp' && sdk.Buttons({ fundingSource: sdk.FUNDING.PAYPAL }).isEligible()) available.add(method);
      if (method === 'ppcp_card' && sdk.CardFields().isEligible()) available.add(method);
      if (method === 'ppcp_googlepay') {
        google = sdk.Googlepay();
        googleConfig = await google.config();
        if (!googleConfig!.isEligible) return;
        await loadScript('https://pay.google.com/gp/p/js/pay.js');
        googleClient = new runtime.google.payments.api.PaymentsClient({
          environment: config.environment === 'sandbox' ? 'TEST' : 'PRODUCTION',
        });
        const ready = await googleClient!.isReadyToPay({
          apiVersion: 2, apiVersionMinor: 0, allowedPaymentMethods: googleConfig!.allowedPaymentMethods,
        });
        if (ready.result) available.add(method);
      }
      if (method === 'ppcp_applepay') {
        if (!runtime.ApplePaySession) {
          await loadScript('https://applepay.cdn-apple.com/jsapi/1.latest/apple-pay-sdk.js');
        }
        if (!runtime.ApplePaySession?.canMakePayments()) return;
        apple = sdk.Applepay();
        appleConfig = await apple.config();
        if (appleConfig!.isEligible) available.add(method);
      }
    } catch {
      // 独立网关不可用时继续提供其他已就绪的支付方式。
    }
  }));

  async function mount(
    method: string,
    container: HTMLElement,
    total: string,
    createOrder: () => Promise<string>,
    complete: (id: string) => Promise<void>,
    report: (message: string) => void,
    billingAddress: SdkObject,
  ) {
    container.replaceChildren();
    if (!available.has(method)) throw new Error('This payment method is unavailable. Choose another payment method.');
    const sdk = sdks.get(method)!;
    const onError = () => report('Payment could not be completed. Please try again or choose another payment method.');
    if (method === 'ppcp') {
      container.className = 'checkout-paypal-buttons';
      const buttons = sdk.Buttons({
        fundingSource: sdk.FUNDING.PAYPAL,
        createOrder,
        onApprove: (data: { orderID: string }) => complete(data.orderID),
        onCancel: () => report('Payment was cancelled. You can try again.'),
        onError,
        style: { layout: 'vertical', shape: 'rect', label: 'pay', height: 48, tagline: false },
      });
      await buttons.render(container);
    } else if (method === 'ppcp_card') {
      container.className = 'checkout-paypal-card-fields';
      const cards = sdk.CardFields({
        createOrder,
        onApprove: (data: { orderID: string }) => complete(data.orderID),
        onError,
        style: {
          body: { padding: '0', margin: '0' },
          input: {
            'font-size': '16px', 'line-height': '24px', padding: '11px 12px',
            color: '#18181b', border: '1px solid #d4d4d8',
            'border-radius': '4px', 'box-shadow': 'none',
          },
        },
      });
      for (const [name, label] of [['NameField', 'Cardholder name'], ['NumberField', 'Card number'], ['ExpiryField', 'Expiration date'], ['CVVField', 'Security code']]) {
        const field = document.createElement('div');
        field.className = 'checkout-paypal-field';
        const heading = document.createElement('span');
        heading.textContent = label;
        const host = document.createElement('div');
        field.append(heading, host);
        container.append(field);
        await cards[name]().render(host);
      }
      const submitBar = document.createElement('div');
      submitBar.className = 'checkout-paypal-card-submit';
      const submit = document.createElement('button');
      submit.type = 'button';
      submit.className = 'checkout-button checkout-button-primary';
      submit.textContent = 'Pay now';
      submit.onclick = async () => {
        submit.disabled = true;
        try { await cards.submit({ billingAddress }); }
        catch { onError(); }
        finally { submit.disabled = false; }
      };
      submitBar.append(submit);
      container.append(submitBar);
    } else if (method === 'ppcp_googlepay') {
      const button = googleClient!.createButton({
        buttonType: 'pay',
        onClick: async () => {
          try {
            const data = await googleClient!.loadPaymentData({
              apiVersion: 2, apiVersionMinor: 0,
              allowedPaymentMethods: googleConfig!.allowedPaymentMethods,
              merchantInfo: googleConfig!.merchantInfo,
              transactionInfo: {
                totalPriceStatus: 'FINAL', totalPrice: total,
                currencyCode: config.currency, countryCode: config.country,
                checkoutOption: 'COMPLETE_IMMEDIATE_PURCHASE',
              },
            });
            const id = await createOrder();
            const result = await google!.confirmOrder({ orderId: id, paymentMethodData: data.paymentMethodData });
            if (result.status === 'PAYER_ACTION_REQUIRED') await google!.initiatePayerAction({ orderId: id });
            else if (result.status !== 'APPROVED') throw new Error('Payment approval failed.');
            await complete(id);
          } catch (error) {
            report((error as SdkObject)?.statusCode === 'CANCELED' ? 'Payment was cancelled. You can try again.' : 'Google Pay could not complete the payment. Please try again.');
          }
        },
      });
      container.append(button);
    } else if (method === 'ppcp_applepay') {
      const button = document.createElement('apple-pay-button');
      button.setAttribute('buttonstyle', 'black');
      button.setAttribute('type', 'pay');
      button.setAttribute('locale', 'en-US');
      button.onclick = () => {
        const session = new runtime.ApplePaySession(4, {
          countryCode: config.country, currencyCode: config.currency,
          merchantCapabilities: appleConfig!.merchantCapabilities,
          supportedNetworks: appleConfig!.supportedNetworks,
          requiredBillingContactFields: ['postalAddress'],
          total: { label: config.display_name || 'Store', amount: total },
        });
        session.onvalidatemerchant = async (event: SdkObject) => {
          try {
            const result = await apple!.validateMerchant({ validationUrl: event.validationURL, displayName: config.display_name });
            session.completeMerchantValidation(result.merchantSession);
          } catch { session.abort(); onError(); }
        };
        session.onpaymentauthorized = async (event: SdkObject) => {
          let authorized = false;
          try {
            const id = await createOrder();
            const result = await apple!.confirmOrder({ orderId: id, token: event.payment.token, billingContact: event.payment.billingContact });
            if (result.approveApplePayPayment?.status !== 'APPROVED') throw new Error('Payment approval failed.');
            session.completePayment(runtime.ApplePaySession.STATUS_SUCCESS);
            authorized = true;
            await complete(id);
          } catch {
            if (!authorized) session.completePayment(runtime.ApplePaySession.STATUS_FAILURE);
            onError();
          }
        };
        session.oncancel = () => report('Payment was cancelled. You can try again.');
        session.begin();
      };
      container.append(button);
    }
  }
  return { available, mount };
}
