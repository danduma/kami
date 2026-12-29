package invoice

import "strings"

// words of a printed paper in the languages of Kami and a few more. The text of the lines is the owner's.
var words = map[string]map[string]string{
	"en": {"quote": "Quote", "order": "Order", "invoice": "Invoice", "credit": "Credit note", "number": "Number", "date": "Date", "due": "Due", "valid": "Valid until", "delivered": "Delivered", "reference": "Your reference", "of": "For invoice", "text": "Description", "quantity": "Quantity", "price": "Price", "tax": "Tax", "total": "Total", "net": "Total without tax", "off": "Discount", "gross": "Total", "paid": "Paid", "open": "To pay", "pay": "Please pay to", "holder": "Account holder", "taxId": "VAT number", "localTaxId": "Tax number", "scan": "Pay by app", "page": "Page",
		"exempt": "Exempt from tax", "reverse-charge": "Reverse charge: the customer owes the tax", "export": "Export outside the EU, free of tax", "intra-community": "Delivery within the EU, free of tax", "none": "Not subject to tax"},
	"de": {"quote": "Angebot", "order": "Auftrag", "invoice": "Rechnung", "credit": "Rechnungskorrektur", "number": "Nummer", "date": "Datum", "due": "Zahlbar bis", "valid": "Gültig bis", "delivered": "Leistungsdatum", "reference": "Ihr Zeichen", "of": "Zur Rechnung", "text": "Beschreibung", "quantity": "Menge", "price": "Preis", "tax": "USt.", "total": "Betrag", "net": "Nettobetrag", "off": "Rabatt", "gross": "Gesamtbetrag", "paid": "Bezahlt", "open": "Zu zahlen", "pay": "Bitte überweisen Sie an", "holder": "Kontoinhaber", "taxId": "USt-IdNr.", "localTaxId": "Steuernummer", "scan": "Mit der Banking-App", "page": "Seite",
		"exempt": "Steuerfrei", "reverse-charge": "Steuerschuldnerschaft des Leistungsempfängers", "export": "Steuerfreie Ausfuhrlieferung", "intra-community": "Steuerfreie innergemeinschaftliche Lieferung", "none": "Nicht steuerbar"},
	"es": {"quote": "Presupuesto", "order": "Pedido", "invoice": "Factura", "credit": "Factura rectificativa", "number": "Número", "date": "Fecha", "due": "Vencimiento", "valid": "Válido hasta", "delivered": "Fecha de operación", "reference": "Su referencia", "of": "Factura rectificada", "text": "Descripción", "quantity": "Cantidad", "price": "Precio", "tax": "IVA", "total": "Importe", "net": "Base imponible", "off": "Descuento", "gross": "Total", "paid": "Pagado", "open": "A pagar", "pay": "Transferencia a", "holder": "Titular", "taxId": "NIF-IVA", "localTaxId": "NIF", "scan": "Pagar con la app", "page": "Página",
		"exempt": "Exento de IVA", "reverse-charge": "Inversión del sujeto pasivo", "export": "Exportación exenta de IVA", "intra-community": "Entrega intracomunitaria exenta de IVA", "none": "No sujeto a IVA"},
	"fr": {"quote": "Devis", "order": "Commande", "invoice": "Facture", "credit": "Avoir", "number": "Numéro", "date": "Date", "due": "Échéance", "valid": "Valable jusqu’au", "delivered": "Date de livraison", "reference": "Votre référence", "of": "Sur la facture", "text": "Description", "quantity": "Quantité", "price": "Prix", "tax": "TVA", "total": "Montant", "net": "Total HT", "off": "Remise", "gross": "Total TTC", "paid": "Payé", "open": "À payer", "pay": "À virer sur", "holder": "Titulaire", "taxId": "N° TVA", "localTaxId": "N° fiscal", "scan": "Payer avec l’appli", "page": "Page",
		"exempt": "Exonéré de TVA", "reverse-charge": "Autoliquidation", "export": "Exportation exonérée de TVA", "intra-community": "Livraison intracommunautaire exonérée de TVA", "none": "Non soumis à la TVA"},
	"it": {"quote": "Preventivo", "order": "Ordine", "invoice": "Fattura", "credit": "Nota di credito", "number": "Numero", "date": "Data", "due": "Scadenza", "valid": "Valido fino al", "delivered": "Data di consegna", "reference": "Vostro riferimento", "of": "Per la fattura", "text": "Descrizione", "quantity": "Quantità", "price": "Prezzo", "tax": "IVA", "total": "Importo", "net": "Imponibile", "off": "Sconto", "gross": "Totale", "paid": "Pagato", "open": "Da pagare", "pay": "Bonifico a", "holder": "Intestatario", "taxId": "Partita IVA", "localTaxId": "Codice fiscale", "scan": "Paga con l’app", "page": "Pagina",
		"exempt": "Esente IVA", "reverse-charge": "Inversione contabile", "export": "Esportazione non imponibile IVA", "intra-community": "Cessione intracomunitaria non imponibile IVA", "none": "Fuori campo IVA"},
	"pt": {"quote": "Orçamento", "order": "Encomenda", "invoice": "Fatura", "credit": "Nota de crédito", "number": "Número", "date": "Data", "due": "Vencimento", "valid": "Válido até", "delivered": "Data da entrega", "reference": "A sua referência", "of": "Referente à fatura", "text": "Descrição", "quantity": "Quantidade", "price": "Preço", "tax": "IVA", "total": "Valor", "net": "Total sem IVA", "off": "Desconto", "gross": "Total", "paid": "Pago", "open": "A pagar", "pay": "Transferência para", "holder": "Titular", "taxId": "N.º IVA", "localTaxId": "NIF", "scan": "Pagar com a app", "page": "Página",
		"exempt": "Isento de IVA", "reverse-charge": "IVA – autoliquidação", "export": "Exportação isenta de IVA", "intra-community": "Transmissão intracomunitária isenta de IVA", "none": "Não sujeito a IVA"},
	"nl": {"quote": "Offerte", "order": "Bestelling", "invoice": "Factuur", "credit": "Creditnota", "number": "Nummer", "date": "Datum", "due": "Te betalen voor", "valid": "Geldig tot", "delivered": "Leverdatum", "reference": "Uw kenmerk", "of": "Voor factuur", "text": "Omschrijving", "quantity": "Aantal", "price": "Prijs", "tax": "Btw", "total": "Bedrag", "net": "Totaal zonder btw", "off": "Korting", "gross": "Totaal", "paid": "Betaald", "open": "Te betalen", "pay": "Over te maken naar", "holder": "Rekeninghouder", "taxId": "Btw-nummer", "localTaxId": "Belastingnummer", "scan": "Betaal met de app", "page": "Pagina",
		"exempt": "Vrijgesteld van btw", "reverse-charge": "Btw verlegd", "export": "Uitvoer, vrij van btw", "intra-community": "Intracommunautaire levering, vrij van btw", "none": "Geen btw"},
	"ja": {"quote": "見積書", "order": "注文書", "invoice": "請求書", "credit": "返金明細書", "number": "番号", "date": "日付", "due": "支払期限", "valid": "有効期限", "delivered": "納品日", "reference": "貴社参照番号", "of": "対象の請求書", "text": "内容", "quantity": "数量", "price": "単価", "tax": "税", "total": "金額", "net": "税抜合計", "off": "値引き", "gross": "合計", "paid": "支払済み", "open": "お支払額", "pay": "お振込先", "holder": "口座名義", "taxId": "登録番号", "localTaxId": "税番号", "scan": "アプリで支払う", "page": "ページ",
		"exempt": "非課税", "reverse-charge": "リバースチャージ", "export": "輸出免税", "intra-community": "EU域内免税", "none": "課税対象外"},
	"zh": {"quote": "报价单", "order": "订单", "invoice": "发票", "credit": "贷记通知单", "number": "编号", "date": "日期", "due": "付款期限", "valid": "有效期至", "delivered": "交付日期", "reference": "您的参考号", "of": "对应发票", "text": "说明", "quantity": "数量", "price": "单价", "tax": "税", "total": "金额", "net": "不含税合计", "off": "折扣", "gross": "合计", "paid": "已付", "open": "应付", "pay": "请汇款至", "holder": "户名", "taxId": "增值税号", "localTaxId": "税号", "scan": "用应用付款", "page": "页",
		"exempt": "免税", "reverse-charge": "由客户缴税", "export": "出口免税", "intra-community": "欧盟内部免税交付", "none": "不征税"},
	"ko": {"quote": "견적서", "order": "주문서", "invoice": "청구서", "credit": "대변표", "number": "번호", "date": "날짜", "due": "지급 기한", "valid": "유효 기한", "delivered": "납품일", "reference": "귀사 참조", "of": "대상 청구서", "text": "내용", "quantity": "수량", "price": "단가", "tax": "세금", "total": "금액", "net": "세전 합계", "off": "할인", "gross": "합계", "paid": "지급됨", "open": "지급할 금액", "pay": "입금 계좌", "holder": "예금주", "taxId": "부가세 번호", "localTaxId": "사업자등록번호", "scan": "앱으로 결제", "page": "페이지",
		"exempt": "면세", "reverse-charge": "대리납부", "export": "수출 영세율", "intra-community": "EU 역내 면세 공급", "none": "과세 대상 아님"},
	"zh-tw": {"quote": "報價單", "order": "訂單", "invoice": "請款單", "credit": "折讓單", "number": "編號", "date": "日期", "due": "付款期限", "valid": "有效期至", "delivered": "交付日期", "reference": "您的參考號", "of": "對應請款單", "text": "說明", "quantity": "數量", "price": "單價", "tax": "稅", "total": "金額", "net": "未稅合計", "off": "折扣", "gross": "合計", "paid": "已付", "open": "應付", "pay": "請匯款至", "holder": "戶名", "taxId": "加值稅號", "localTaxId": "統一編號", "scan": "用應用程式付款", "page": "頁",
		"exempt": "免稅", "reverse-charge": "由客戶繳稅", "export": "出口免稅", "intra-community": "歐盟內部免稅交付", "none": "不課稅"},
}

// language finds the words for a language such as pt-BR, and falls back to English.
func language(name string) (string, map[string]string) {
	name = strings.ToLower(strings.ReplaceAll(name, "_", "-"))
	if w, there := words[name]; there {
		return name, w
	}
	short, _, _ := strings.Cut(name, "-")
	if w, there := words[short]; there {
		return short, w
	}
	return "en", words["en"]
}

// Word is one word on a paper, such as "invoice".
func Word(key, lang string) string { _, w := language(lang); return w[key] }

// Reason says why there is no tax.
func Reason(kind, lang string) string { return Word(kind, lang) }
