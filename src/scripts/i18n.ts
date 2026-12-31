const dictionary: Record<string, Record<string, string>> = {
  Home: { it: 'Home', fr: 'Accueil', de: 'Startseite', ar: 'الرئيسية' },
  Shop: { it: 'Negozio', fr: 'Boutique', de: 'Shop', ar: 'المتجر' },
  Blog: { it: 'Blog', fr: 'Blog', de: 'Blog', ar: 'المدونة' },
  'About us': { it: 'Chi siamo', fr: 'À propos', de: 'Über uns', ar: 'من نحن' },
  'Contact us': { it: 'Contatti', fr: 'Nous contacter', de: 'Kontakt', ar: 'اتصل بنا' },
  Payment: { it: 'Pagamento', fr: 'Paiement', de: 'Zahlung', ar: 'الدفع' },
  Warranty: { it: 'Garanzia', fr: 'Garantie', de: 'Garantie', ar: 'الضمان' },
  'Shipping & Returns': { it: 'Spedizioni e resi', fr: 'Livraison et retours', de: 'Versand & Rückgabe', ar: 'الشحن والإرجاع' },
  Search: { it: 'Cerca', fr: 'Rechercher', de: 'Suchen', ar: 'بحث' },
  Featured: { it: 'In evidenza', fr: 'En vedette', de: 'Empfohlen', ar: 'مميز' },
  'Most Loved Products': { it: 'Prodotti più amati', fr: 'Produits préférés', de: 'Beliebte Produkte', ar: 'المنتجات المفضلة' },
  'Shop Collection': { it: 'Acquista la collezione', fr: 'Voir la collection', de: 'Kollektion ansehen', ar: 'تسوق المجموعة' },
  'No published products yet.': { it: 'Nessun prodotto pubblicato.', fr: 'Aucun produit publié.', de: 'Noch keine veröffentlichten Produkte.', ar: 'لا توجد منتجات منشورة بعد.' },
};

function language() {
  try { return localStorage.getItem('wokiee-language') || document.documentElement.lang.slice(0, 2) || 'en'; }
  catch { return document.documentElement.lang.slice(0, 2) || 'en'; }
}

function translate(languageCode: string) {
  if (languageCode === 'en') return;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  nodes.forEach((node) => {
    const value = node.nodeValue?.trim();
    if (!value || !dictionary[value]?.[languageCode]) return;
    node.nodeValue = node.nodeValue!.replace(value, dictionary[value][languageCode]);
  });
  document.querySelectorAll<HTMLElement>('[placeholder]').forEach((node) => {
    const value = node.getAttribute('placeholder') || '';
    if (dictionary[value]?.[languageCode]) node.setAttribute('placeholder', dictionary[value][languageCode]);
  });
}

translate(language());
