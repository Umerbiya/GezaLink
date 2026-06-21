'use client';

import { Document, Page, Text, View, StyleSheet, PDFDownloadLink, Font } from '@react-pdf/renderer';
import { Download, Loader2 } from 'lucide-react';
import { useState, useEffect } from 'react';

// Create styles for PDF
const styles = StyleSheet.create({
  page: { padding: 40, fontFamily: 'Helvetica' },
  header: { marginBottom: 30, borderBottomWidth: 1, borderBottomColor: '#e2e8f0', paddingBottom: 20 },
  companyName: { fontSize: 24, fontWeight: 'bold', color: '#4f46e5' },
  title: { fontSize: 18, marginTop: 20, color: '#0f172a', fontWeight: 'bold' },
  section: { marginVertical: 10, padding: 10, backgroundColor: '#f8fafc', borderRadius: 4 },
  row: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
  label: { fontSize: 10, color: '#64748b' },
  value: { fontSize: 12, color: '#0f172a', fontWeight: 'bold' },
  amountContainer: { marginTop: 20, padding: 15, backgroundColor: '#e0e7ff', borderRadius: 4, flexDirection: 'row', justifyContent: 'space-between' },
  amountLabel: { fontSize: 14, color: '#3730a3', fontWeight: 'bold' },
  amountValue: { fontSize: 18, color: '#312e81', fontWeight: 'bold' },
  footer: { position: 'absolute', bottom: 40, left: 40, right: 40, textAlign: 'center', color: '#94a3b8', fontSize: 10, borderTopWidth: 1, borderTopColor: '#e2e8f0', paddingTop: 10 },
});

interface InvoiceDocumentProps {
  brokerName: string;
  listingTitle: string;
  amount: string;
  bankReference: string;
  date: string;
}

const InvoiceDocument = ({ brokerName, listingTitle, amount, bankReference, date }: InvoiceDocumentProps) => (
  <Document>
    <Page size="A4" style={styles.page}>
      <View style={styles.header}>
        <Text style={styles.companyName}>KirayLink Marketplace</Text>
      </View>
      
      <Text style={styles.title}>Commission Payout Invoice</Text>
      
      <View style={{ marginTop: 20 }}>
        <View style={styles.row}>
          <View>
            <Text style={styles.label}>Date</Text>
            <Text style={styles.value}>{new Date(date).toLocaleDateString()}</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={styles.label}>Bank Reference ID</Text>
            <Text style={styles.value}>{bankReference}</Text>
          </View>
        </View>
      </View>

      <View style={styles.section}>
        <View style={styles.row}>
          <Text style={styles.label}>Broker Name</Text>
          <Text style={styles.value}>{brokerName}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Listing</Text>
          <Text style={styles.value}>{listingTitle}</Text>
        </View>
      </View>

      <View style={styles.amountContainer}>
        <Text style={styles.amountLabel}>Total Settled Amount</Text>
        <Text style={styles.amountValue}>{amount} ETB</Text>
      </View>

      <View style={styles.footer}>
        <Text>This is a computer-generated document. No signature is required.</Text>
        <Text style={{ marginTop: 4 }}>KirayLink Technologies - Addis Ababa, Ethiopia</Text>
      </View>
    </Page>
  </Document>
);

export function InvoiceDownloadButton({ brokerName, listingTitle, amount, bankReference, date }: InvoiceDocumentProps) {
  // Fix hydration issues with dynamic PDF rendering
  const [isClient, setIsClient] = useState(false);

  useEffect(() => {
    setIsClient(true);
  }, []);

  if (!isClient) {
    return (
      <button disabled className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-400">
        <Loader2 size={14} className="animate-spin" /> Preparing...
      </button>
    );
  }

  return (
    <PDFDownloadLink
      document={<InvoiceDocument brokerName={brokerName} listingTitle={listingTitle} amount={amount} bankReference={bankReference} date={date} />}
      fileName={`KirayLink_Invoice_${bankReference}.pdf`}
      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100 transition-colors shadow-sm"
    >
      {/* @ts-ignore - React-PDF types are slightly annoying with render props sometimes */}
      {({ loading }) => (
        <>
          {loading ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
          {loading ? 'Generating...' : 'Download Invoice'}
        </>
      )}
    </PDFDownloadLink>
  );
}
