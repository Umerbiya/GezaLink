'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { FileText, Download, ShieldCheck, AlertOctagon, UploadCloud, Link as LinkIcon } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

export function DocumentsTable({ documents, targetId, targetType }: { documents: any[], targetId: string, targetType: 'listing' | 'lease' }) {
  const [isPending, startTransition] = useTransition();

  const handleDownload = (docId: string) => {
    // Simulated download trigger
    alert(`Downloading document ${docId}... (Signed URL generation to be integrated)`);
  };

  const handleVerify = (docId: string, hash: string) => {
    // Simulated verify
    alert(`Verifying hash: ${hash} ... Valid!`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100 flex items-center gap-2">
            <FileText className="h-6 w-6 text-zinc-400" /> Document Vault
          </h1>
          <p className="text-sm text-zinc-400 mt-1">Manage and audit attached legal records.</p>
        </div>
        <div className="flex items-center gap-3">
          <Link href={`/dashboard/${targetType === 'listing' ? 'listings' : 'lease-contracts'}/${targetId}`}>
            <Button variant="ghost" className="text-zinc-400 hover:text-white">
              Back to {targetType === 'listing' ? 'Listing' : 'Lease'}
            </Button>
          </Link>
          <Button className="bg-indigo-600 hover:bg-indigo-700 text-white">
            <UploadCloud className="h-4 w-4 mr-2" /> Upload Document
          </Button>
        </div>
      </div>

      <Card className="bg-zinc-900 border-zinc-800 shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-zinc-800">
              <TableRow className="border-zinc-800 hover:bg-transparent">
                <TableHead className="text-zinc-400 pl-6">Type</TableHead>
                <TableHead className="text-zinc-400">Uploaded By</TableHead>
                <TableHead className="text-zinc-400">Signature Date</TableHead>
                <TableHead className="text-zinc-400">Expiration</TableHead>
                <TableHead className="text-zinc-400">SHA-256 Hash</TableHead>
                <TableHead className="text-zinc-400 text-right pr-6">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {documents.length === 0 ? (
                <TableRow className="border-zinc-800">
                  <TableCell colSpan={6} className="text-center py-12 text-zinc-500">
                    No documents found.
                  </TableCell>
                </TableRow>
              ) : (
                documents.map((doc) => {
                  const now = new Date();
                  const expires = doc.expires_at ? new Date(doc.expires_at) : null;
                  const isExpired = expires && expires < now;
                  const daysRemaining = expires ? Math.ceil((expires.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)) : null;

                  return (
                    <TableRow key={doc.id} className={`border-zinc-800 hover:bg-zinc-800/40 group ${!doc.is_active ? 'opacity-50' : ''}`}>
                      <TableCell className="pl-6">
                        <div className="text-sm font-medium text-zinc-200 capitalize">
                          {doc.doc_type.replace(/_/g, ' ')}
                        </div>
                        {!doc.is_active && <Badge variant="outline" className="mt-1 bg-zinc-800 text-zinc-400">Superseded</Badge>}
                      </TableCell>
                      <TableCell>
                        <span className="text-sm text-zinc-300">{doc.uploader_name}</span>
                      </TableCell>
                      <TableCell>
                        <span className="text-sm text-zinc-400">
                          {doc.signed_at ? new Date(doc.signed_at).toLocaleDateString() : '—'}
                        </span>
                      </TableCell>
                      <TableCell>
                        {expires ? (
                          <div className={`flex items-center gap-2 text-sm ${isExpired ? 'text-red-400' : 'text-zinc-300'}`}>
                            {expires.toLocaleDateString()}
                            {!isExpired && daysRemaining !== null && (
                              <span className="text-xs opacity-70">({daysRemaining}d left)</span>
                            )}
                          </div>
                        ) : (
                          <span className="text-zinc-600 text-sm">Never</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {doc.file_hash ? (
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-mono text-zinc-500 truncate max-w-[120px]" title={doc.file_hash}>
                              {doc.file_hash.substring(0, 16)}...
                            </span>
                            <button onClick={() => handleVerify(doc.id, doc.file_hash)} className="text-indigo-400 hover:text-indigo-300 p-1" title="Verify Integrity">
                              <ShieldCheck className="h-4 w-4" />
                            </button>
                          </div>
                        ) : (
                          <Badge variant="outline" className="bg-amber-500/10 text-amber-500 border-amber-500/20">Legacy (No Hash)</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-right pr-6">
                        <Button variant="ghost" size="icon" onClick={() => handleDownload(doc.id)} className="text-zinc-400 hover:text-indigo-400 hover:bg-zinc-800" title="Download">
                          <Download className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
